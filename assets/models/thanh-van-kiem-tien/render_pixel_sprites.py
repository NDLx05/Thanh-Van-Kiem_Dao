#!/usr/bin/env python3
"""
Blender 5.3.1 3D -> Crisp Multi-Frame HD-2D Pixel Art Sprite Converter for Thanh Vân Kiếm Tiên.
Uses:
  - Stylized 3-band Cel/Toon shaders (inspired by blender-stylized-npr) with Standard view transform
  - In-memory 11-bone analytical FK armature rig (never mutating thanh_van_kiem_tien.blend)
  - 4x supersampled Cycles renders -> PIL BOX downsample -> hard pixel alpha -> adaptive quantization
    -> 1px selective dark-indigo outline
  - Outputs packed spritesheet (`240x256`) + 3x zoomed showcase (`thanh_van_kiem_tien_pixel_showcase.png`)

Usage:
  blender -b assets/models/thanh-van-kiem-tien/thanh_van_kiem_tien.blend --factory-startup --python-exit-code 1 \
      -P assets/models/thanh-van-kiem-tien/render_pixel_sprites.py
"""

import json
import math
import os
import shutil
import subprocess
import sys

PACK_ONLY = "--pack-only" in sys.argv

if not PACK_ONLY:
    import bpy
    from mathutils import Euler, Matrix, Vector

    sys.path.insert(0, os.path.expanduser("~/.agents/skills/blender-stylized-npr/scripts"))
    import toon_setup  # noqa: E402


ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(ROOT_DIR, "pixel_art")
RAW_DIR = "/tmp/tk_3d_pixel_raw"

SPRITE_W, SPRITE_H = 40, 48
FLY_W, FLY_H = 68, 50
PORT_W, PORT_H = 64, 64
SUPERSAMPLE = 4
DIRS_LIST = [("down", 0.0), ("right", 90.0), ("up", 180.0), ("left", -90.0)]
COLS_ORDER = ["idle0", "idle1", "run0", "run1", "run2", "atk0"]


def setup_toon_and_fast_cycles():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 1
    scene.cycles.diffuse_bounces = 1
    scene.cycles.glossy_bounces = 1
    scene.cycles.transparent_max_bounces = 4
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"

    # Hide studio backdrop light contributions cleanly
    if scene.world and scene.world.node_tree:
        bg = next((n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND"), None)
        if bg:
            bg.inputs["Strength"].default_value = 0.0

    char_mesh_names = [
        o.name for o in bpy.data.objects
        if o.type == "MESH" and not o.name.startswith("NPR_")
    ]

    # Apply 3-band crisp cel shading using EL4CTEO blender-stylized-npr
    toon_setup.run(
        objects=char_mesh_names,
        bands=3,
        threshold=-0.08,
        softness=0.015,
        shadow_tint=(0.68, 0.68, 0.82),
        rim=0.28,
        spec=0.18,
        lighting="key",
        outline=0.0,
    )

    scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = 0.06

    # Disable harsh specular dot on skin, eyes, and white robes; keep luminous glow on sword blades & eye iris!
    no_spec_mats = {"M_Skin", "M_Skin_Lip", "M_Eye_Sclera", "M_Eye_Pupil", "M_Brows_Lashes", "M_Hanfu_Ivory", "M_Sleeve_White"}
    glow_presets = {
        "M_Sword_BladeCore": ((0.76, 0.99, 0.92, 1.0), 1.35),
        "M_Sword_BladeEdge": ((0.30, 0.82, 0.78, 1.0), 1.15),
        "M_Eye_Catchlight": ((1.0, 1.0, 1.0, 1.0), 1.40),
        "M_Eye_Iris_Bright": ((0.36, 0.94, 0.86, 1.0), 1.30),
    }

    toon_nodes = []
    for mat in bpy.data.materials:
        if not mat or not mat.node_tree:
            continue
        nt = mat.node_tree
        if mat.name in glow_presets:
            toon_setup._remove_mat(mat)
            out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
            if out:
                col, strength = glow_presets[mat.name]
                em = nt.nodes.new("ShaderNodeEmission")
                em.inputs["Color"].default_value = col
                em.inputs["Strength"].default_value = strength
                nt.links.new(em.outputs[0], out.inputs["Surface"])
            continue

        gn = nt.nodes.get(toon_setup.TAG + "toon")
        if gn:
            if mat.name in no_spec_mats:
                gn.inputs["Specular"].default_value = 0.0
                if mat.name in ("M_Skin", "M_Skin_Lip"):
                    gn.inputs["Shadow Tint"].default_value = (0.72, 0.56, 0.54, 1.0)
                    gn.inputs["Rim"].default_value = 0.0
                elif mat.name in ("M_Hanfu_Ivory", "M_Sleeve_White"):
                    gn.inputs["Shadow Tint"].default_value = (0.78, 0.84, 0.92, 1.0)
            elif mat.name in ("M_Hair_Indigo", "M_Hair_IndigoDark"):
                gn.inputs["Specular"].default_value = 0.10
                gn.inputs["Rim"].default_value = 0.22
                gn.inputs["Shadow Tint"].default_value = (0.52, 0.54, 0.72, 1.0)
            elif mat.name in ("M_Antique_Gold", "M_Antique_GoldBright", "M_Gold_Brocade"):
                gn.inputs["Specular"].default_value = 0.40
                gn.inputs["Shadow Tint"].default_value = (0.64, 0.54, 0.44, 1.0)
            toon_nodes.append(gn)

    # Remove scripted driver dependency so headless --factory-startup updates light vector deterministically
    for gn in toon_nodes:
        sock = gn.inputs.get("Light Direction")
        if sock is not None:
            sock.driver_remove("default_value")

    return toon_nodes


def set_toon_light_dir(toon_nodes, vec):
    v = Vector(vec).normalized()
    tup = (v.x, v.y, v.z)
    for gn in toon_nodes:
        gn.inputs["Light Direction"].default_value = tup


def build_in_memory_rig():
    arm_data = bpy.data.armatures.new("Armature_PixelRig")
    arm_obj = bpy.data.objects.new("Armature_PixelRig", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)

    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    bones_spec = [
        ("Pelvis",     ( 0.000,  0.004, 0.960), ( 0.000,  0.004, 1.120), None),
        ("Spine",      ( 0.000,  0.005, 1.120), ( 0.000,  0.006, 1.440), "Pelvis"),
        ("Head",       ( 0.000,  0.006, 1.460), ( 0.000,  0.006, 1.800), "Spine"),
        ("UpperArm.R", (-0.155,  0.008, 1.402), (-0.275,  0.012, 1.180), "Spine"),
        ("Forearm.R",  (-0.275,  0.012, 1.180), (-0.386, -0.026, 0.924), "UpperArm.R"),
        ("UpperArm.L", ( 0.155,  0.008, 1.402), ( 0.275,  0.012, 1.180), "Spine"),
        ("Forearm.L",  ( 0.275,  0.012, 1.180), ( 0.386, -0.026, 0.924), "UpperArm.L"),
        ("Thigh.R",    (-0.100,  0.004, 0.960), (-0.114,  0.000, 0.560), "Pelvis"),
        ("Shin.R",     (-0.114,  0.000, 0.560), (-0.118,  0.000, 0.040), "Thigh.R"),
        ("Thigh.L",    ( 0.100,  0.004, 0.960), ( 0.114,  0.000, 0.560), "Pelvis"),
        ("Shin.L",     ( 0.114,  0.000, 0.560), ( 0.118,  0.000, 0.040), "Thigh.L"),
    ]
    created = {}
    for bname, h, t, parent in bones_spec:
        b = eb.new(bname)
        b.head = Vector(h)
        b.tail = Vector(t)
        if parent:
            b.parent = created[parent]
        created[bname] = b

    bpy.ops.object.mode_set(mode="OBJECT")

    deform_names = [b[0] for b in bones_spec]

    def smooth01(t):
        t = max(0.0, min(1.0, t))
        return t * t * (3.0 - 2.0 * t)

    def add_w(vgroups, bname, vi, w):
        if w > 1e-4:
            vgroups[bname].add([vi], w, "ADD")

    rigid_head_objs = {
        "Eyes_L_R", "Eyebrows_Lashes", "Hair_Scalp_Crown",
        "Hair_Topknot", "Headpiece_JadeCrown", "Headpiece_Hairpin",
    }
    spine_rigid_objs = {
        "Hanfu_Inner_YCollar", "Belt_WaistSash", "Prop_BackScabbard",
    }

    char_objs = [
        o for o in bpy.data.objects
        if o.type == "MESH" and o.name != "Prop_FlyingSword_Main" and not o.name.startswith("NPR_")
    ]

    for ob in char_objs:
        vgroups = {bn: ob.vertex_groups.new(name=bn) for bn in deform_names}
        name = ob.name
        verts = ob.data.vertices

        for v in verts:
            co = v.co
            x, y, z = co.x, co.y, co.z
            ws = {}

            if name in rigid_head_objs:
                ws["Head"] = 1.0
            elif name == "Head_Face":
                wh = smooth01((z - 1.445) / 0.055)
                ws["Head"] = wh
                ws["Spine"] = 1.0 - wh
            elif name == "Hair_Bangs_SideLocks":
                wh = 0.85 + 0.15 * smooth01((z - 1.32) / 0.14)
                ws["Head"] = wh
                ws["Spine"] = 1.0 - wh
            elif name in ("Hair_Back_Strands", "Hair_Ribbons_Cyan"):
                wh = smooth01((z - 1.25) / 0.35)
                ws["Head"] = wh
                ws["Spine"] = 1.0 - wh
            elif name in spine_rigid_objs:
                if name == "Belt_WaistSash":
                    wp = smooth01((1.14 - z) / 0.08)
                    ws["Pelvis"] = wp
                    ws["Spine"] = 1.0 - wp
                else:
                    ws["Spine"] = 1.0
            elif name in ("Accessory_JadePendant", "Belt_GoldBuckle_Cord"):
                # Follow pelvis near waist, trail softly toward thigh/pelvis below
                wp = 0.72 + 0.28 * smooth01((z - 0.85) / 0.25)
                side = "R" if x < 0 else "L"
                ws["Pelvis"] = wp
                ws[f"Thigh.{side}"] = 1.0 - wp
            elif name == "Bracers_Forearm_Dark":
                side = "L" if x > 0 else "R"
                ws[f"Forearm.{side}"] = 1.0
            elif name == "Sleeves_Wide_White":
                side = "L" if x > 0 else "R"
                ax = abs(x)
                w_arm = smooth01((ax - 0.165) / 0.065)
                w_fore = smooth01((ax - 0.265) / 0.065) * w_arm
                ws["Spine"] = 1.0 - w_arm
                ws[f"UpperArm.{side}"] = w_arm - w_fore
                ws[f"Forearm.{side}"] = w_fore
            elif name == "Body_Base_TorsoHands":
                ax = abs(x)
                if ax > 0.155:
                    side = "L" if x > 0 else "R"
                    w_arm = smooth01((ax - 0.155) / 0.045)
                    w_fore = smooth01((0.025 + (1.18 - z)) / 0.060) * smooth01((ax - 0.245) / 0.040)
                    w_fore = min(w_arm, w_fore)
                    ws["Spine"] = 1.0 - w_arm
                    ws[f"UpperArm.{side}"] = w_arm - w_fore
                    ws[f"Forearm.{side}"] = w_fore
                else:
                    ws["Spine"] = 1.0
            elif name == "Trousers_Inner_Dark":
                if z >= 0.99:
                    ws["Pelvis"] = 1.0
                else:
                    w_thigh = smooth01((0.99 - z) / 0.07)
                    side = "L" if x >= 0 else "R"
                    center_blend = smooth01(abs(x) / 0.035)
                    w_shin = smooth01((0.58 - z) / 0.08) * w_thigh
                    ws["Pelvis"] = 1.0 - w_thigh * (0.35 + 0.65 * center_blend)
                    rem = 1.0 - ws["Pelvis"]
                    ws[f"Thigh.{side}"] = rem * (1.0 - w_shin)
                    ws[f"Shin.{side}"] = rem * w_shin
            elif name == "Boots_CloudTread":
                side = "L" if x >= 0 else "R"
                ws[f"Shin.{side}"] = 1.0
            elif name == "Hanfu_Inner_FrontApron":
                if z >= 1.04:
                    ws["Pelvis"] = 1.0
                else:
                    w_leg = 0.42 * smooth01((1.04 - z) / 0.35)
                    w_shin = w_leg * 0.35 * smooth01((0.56 - z) / 0.18)
                    ws["Pelvis"] = 1.0 - w_leg
                    ws["Thigh.L"] = (w_leg - w_shin) * 0.5
                    ws["Thigh.R"] = (w_leg - w_shin) * 0.5
                    ws["Shin.L"] = w_shin * 0.5
                    ws["Shin.R"] = w_shin * 0.5
            elif name == "Robe_Outer_JadeTeal":
                if z >= 1.12:
                    ws["Spine"] = 1.0
                elif z >= 1.02:
                    ws["Pelvis"] = smooth01((1.12 - z) / 0.10)
                    ws["Spine"] = 1.0 - ws["Pelvis"]
                else:
                    w_follow = 0.65 * smooth01((1.02 - z) / 0.30)
                    w_lr = smooth01((abs(x) - 0.03) / 0.08)
                    w_shin = smooth01((0.56 - z) / 0.18)
                    ws["Pelvis"] = 1.0 - w_follow
                    if x >= 0:
                        left_share = 0.5 + 0.5 * w_lr
                        right_share = 1.0 - left_share
                    else:
                        right_share = 0.5 + 0.5 * w_lr
                        left_share = 1.0 - right_share
                    ws["Thigh.L"] = w_follow * left_share * (1.0 - 0.35 * w_shin)
                    ws["Shin.L"] = w_follow * left_share * (0.35 * w_shin)
                    ws["Thigh.R"] = w_follow * right_share * (1.0 - 0.35 * w_shin)
                    ws["Shin.R"] = w_follow * right_share * (0.35 * w_shin)
            else:
                ws["Spine"] = 1.0

            tot = sum(ws.values())
            if tot <= 1e-6:
                add_w(vgroups, "Spine", v.index, 1.0)
            else:
                for bn, w in ws.items():
                    add_w(vgroups, bn, v.index, w / tot)

        mod = ob.modifiers.new(name="PixelRig", type="ARMATURE")
        mod.object = arm_obj
        mod.use_vertex_groups = True

    return arm_obj


def reset_pose(arm_obj):
    for pb in arm_obj.pose.bones:
        pb.location = Vector((0.0, 0.0, 0.0))
        pb.rotation_mode = "XYZ"
        pb.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        pb.scale = Vector((1.0, 1.0, 1.0))


def apply_pose(arm_obj, pose_dict):
    reset_pose(arm_obj)
    for bname, cfg in pose_dict.items():
        pb = arm_obj.pose.bones.get(bname)
        if not pb:
            continue
        r_rest = pb.bone.matrix_local.to_3x3()
        r_inv = r_rest.inverted()
        if "rot" in cfg:
            r_w = Euler([math.radians(a) for a in cfg["rot"]], "XYZ").to_matrix()
            pb.rotation_euler = (r_inv @ r_w @ r_rest).to_euler("XYZ")
        if "loc" in cfg:
            pb.location = r_inv @ Vector(cfg["loc"])
        if "scale" in cfg:
            sx, sy, sz = cfg["scale"]
            pb.scale = Vector((sx, sz, sy)) if bname in ("Head", "Spine") else Vector((sx, sy, sz))
    bpy.context.view_layer.update()


def set_ortho_camera(cam_obj, angle_deg, ortho_scale=2.28, target_z=0.98):
    rad = math.radians(angle_deg)
    # Direction vector from target to camera: angle 0 = -Y (front), +90 = +X (viewer sees right profile -> char's left)
    # Check game facing convention:
    # dir='right': viewer sees character walking RIGHT (+X on screen), so camera is on character's RIGHT (-X in world)!
    #Wait: in Blender, character faces -Y!
    # Look from -X toward +X: character front (-Y) points to viewer's RIGHT! So camera at (-dist, 0, ...) shows character facing RIGHT!
    # Look from +X toward -X: character front (-Y) points to viewer's LEFT! So camera at (+dist, 0, ...) shows character facing LEFT!
    # Wait let's double-check coordinate system in Blender:
    # Up = +Z. Camera at (-5, 0, 1) looking at (0,0,1) along +X: forward=+X, up=+Z -> right = forward x up = (1,0,0)x(0,0,1) = (0, -1, 0) = -Y!
    # Yes! So character's nose/front (-Y) appears pointing to the RIGHT of the image when camera is at (-5, 0, z)!
    cam_dir = Vector((-math.sin(rad), -math.cos(rad), 0.21)).normalized()
    dist = 6.0
    target = Vector((0.0, 0.0, target_z))
    cam_obj.data.type = "ORTHO"
    cam_obj.data.ortho_scale = ortho_scale
    cam_obj.location = target + cam_dir * dist
    cam_obj.rotation_euler = (target - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    # Keep toon key light consistently upper-left-front relative to camera!
    cam_mat = cam_obj.rotation_euler.to_matrix()
    light_vec = (cam_mat @ Vector((-0.55, 0.72, 0.85))).normalized()
    return light_vec


def pixelize_sprite(raw_path, target_w, target_h, n_colors=48, add_outline=True):
    im = Image.open(raw_path).convert("RGBA")
    small = im.resize((target_w, target_h), Image.Resampling.BOX)
    px = small.load()

    # Build hard pixel-art silhouette alpha mask first
    alpha_mask = [[False] * target_w for _ in range(target_h)]
    rgb_img = Image.new("RGB", (target_w, target_h), (24, 34, 52))
    r_px = rgb_img.load()
    for y in range(target_h):
        for x in range(target_w):
            r, g, b, a = px[x, y]
            if a >= 100:
                alpha_mask[y][x] = True
                r_px[x, y] = (r, g, b)

    # Quantize ONLY opaque sprite pixels cleanly into crisp palette clusters (zero black/bg contamination!)
    opaque_coords = [(x, y) for y in range(target_h) for x in range(target_w) if alpha_mask[y][x]]
    if opaque_coords:
        strip = Image.new("RGB", (len(opaque_coords), 1))
        sp = strip.load()
        for idx, (x, y) in enumerate(opaque_coords):
            sp[idx, 0] = r_px[x, y]
        q_strip = strip.quantize(colors=n_colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert("RGB")
        qp = q_strip.load()
        for idx, (x, y) in enumerate(opaque_coords):
            r_px[x, y] = qp[idx, 0]

    out = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    op = out.load()
    for x, y in opaque_coords:
        r, g, b = r_px[x, y]
        op[x, y] = (r, g, b, 255)

    if add_outline:
        # 1px selective dark-indigo outline (#141A2B blended 25% with nearest opaque neighbor)
        outline_pts = []
        for y in range(target_h):
            for x in range(target_w):
                if alpha_mask[y][x]:
                    continue
                nbrs = []
                for nx, ny in ((x, y - 1), (x, y + 1), (x - 1, y), (x + 1, y)):
                    if 0 <= nx < target_w and 0 <= ny < target_h and alpha_mask[ny][nx]:
                        nbrs.append(op[nx, ny][:3])
                if nbrs:
                    # Blend 25% of nearest opaque neighbor with dark midnight-indigo #141A2B
                    nr, ng, nb = nbrs[0]
                    or_ = int(round(0x14 * 0.75 + nr * 0.25))
                    og_ = int(round(0x1A * 0.75 + ng * 0.25))
                    ob_ = int(round(0x2B * 0.75 + nb * 0.25))
                    outline_pts.append((x, y, (or_, og_, ob_, 255)))
        for x, y, col in outline_pts:
            op[x, y] = col

    return out


def pixelize_portrait(raw_path, target_w=64, target_h=64, n_colors=48):
    im = Image.open(raw_path).convert("RGBA")
    small = im.resize((target_w, target_h), Image.Resampling.BOX)
    # Composite over deep slate Xuanxia backdrop (#1C2A3A) matching reference portrait
    bg = Image.new("RGBA", (target_w, target_h), (28, 42, 58, 255))
    bg.alpha_composite(small)
    q = bg.convert("RGB").quantize(colors=n_colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    return q.convert("RGBA")


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(RAW_DIR, exist_ok=True)

    toon_nodes = setup_toon_and_fast_cycles()
    arm_obj = build_in_memory_rig()
    sword_obj = bpy.data.objects["Prop_FlyingSword_Main"]
    cam_obj = bpy.data.objects["Studio_Camera"]
    scene = bpy.context.scene

    # Save pristine transform of Prop_FlyingSword_Main to reuse as exact reference for handheld/flying poses
    sword_orig_mat = sword_obj.matrix_world.copy()

    # Scale helper for HD-2D sprite readability (1.36x stylized head + slightly broader shoulders at 40x48!)
    SPRITE_HEAD_MOD = {
        "Head": {"scale": (1.36, 1.36, 1.36)},
        "Spine": {"scale": (1.06, 1.06, 1.00)},
    }

    def merge_poses(base, extra):
        out = {k: dict(v) for k, v in base.items()}
        for k, v in extra.items():
            if k not in out:
                out[k] = dict(v)
            else:
                out[k].update(v)
        return out

    # Poses in armature world space (+X=char left, -Y=char front, +Z=up):
    # Torso forward lean is +X; Limb forward swing is -X; Knee bend back is +X; Right arm outward is +Y
    poses_turn = {
        "idle0": SPRITE_HEAD_MOD,
        "idle1": merge_poses(SPRITE_HEAD_MOD, {
            "Spine": {"rot": (-2.5, 0.0, 0.0), "loc": (0.0, 0.0, 0.012)},
            "UpperArm.R": {"rot": (0.0, 4.0, 0.0)},
            "UpperArm.L": {"rot": (0.0, -4.0, 0.0)},
        }),
        "run0": merge_poses(SPRITE_HEAD_MOD, {
            "Pelvis": {"rot": (5.0, 0.0, 0.0), "loc": (0.0, 0.0, 0.015)},
            "Spine": {"rot": (7.0, 0.0, -5.0)},
            "Thigh.L": {"rot": (-26.0, 0.0, 0.0)},
            "Shin.L": {"rot": (16.0, 0.0, 0.0)},
            "Thigh.R": {"rot": (22.0, 0.0, 0.0)},
            "Shin.R": {"rot": (24.0, 0.0, 0.0)},
            "UpperArm.R": {"rot": (-24.0, 8.0, 0.0)},
            "Forearm.R": {"rot": (-18.0, 0.0, 0.0)},
            "UpperArm.L": {"rot": (22.0, -8.0, 0.0)},
        }),
        "run1": merge_poses(SPRITE_HEAD_MOD, {
            "Pelvis": {"rot": (4.0, 0.0, 0.0), "loc": (0.0, 0.0, 0.036)},
            "Spine": {"rot": (6.0, 0.0, 0.0)},
            "Thigh.R": {"rot": (-8.0, 0.0, 0.0)},
            "Shin.R": {"rot": (20.0, 0.0, 0.0)},
            "Thigh.L": {"rot": (6.0, 0.0, 0.0)},
            "UpperArm.R": {"rot": (6.0, 6.0, 0.0)},
            "UpperArm.L": {"rot": (-6.0, -6.0, 0.0)},
        }),
        "run2": merge_poses(SPRITE_HEAD_MOD, {
            "Pelvis": {"rot": (5.0, 0.0, 0.0), "loc": (0.0, 0.0, 0.015)},
            "Spine": {"rot": (7.0, 0.0, 5.0)},
            "Thigh.R": {"rot": (-26.0, 0.0, 0.0)},
            "Shin.R": {"rot": (16.0, 0.0, 0.0)},
            "Thigh.L": {"rot": (22.0, 0.0, 0.0)},
            "Shin.L": {"rot": (24.0, 0.0, 0.0)},
            "UpperArm.L": {"rot": (-24.0, -8.0, 0.0)},
            "Forearm.L": {"rot": (-18.0, 0.0, 0.0)},
            "UpperArm.R": {"rot": (22.0, 8.0, 0.0)},
        }),
        "atk0": merge_poses(SPRITE_HEAD_MOD, {
            "Pelvis": {"rot": (7.0, 0.0, 14.0)},
            "Spine": {"rot": (9.0, 0.0, 16.0)},
            "Head": {"rot": (-4.0, 0.0, -14.0), "scale": (1.36, 1.36, 1.36)},
            "UpperArm.R": {"rot": (-54.0, 14.0, 8.0)},
            "Forearm.R": {"rot": (-30.0, 0.0, 0.0)},
            "UpperArm.L": {"rot": (22.0, -14.0, 0.0)},
            "Forearm.L": {"rot": (-28.0, 0.0, 0.0)},
            "Thigh.R": {"rot": (-18.0, 6.0, 0.0)},
            "Thigh.L": {"rot": (16.0, -8.0, 0.0)},
            "Shin.L": {"rot": (18.0, 0.0, 0.0)},
        }),
    }

    orig_origin = Vector((-0.58, -0.22, 0.84))
    orig_rot = Euler((math.radians(14), math.radians(-152), math.radians(10)), "XYZ").to_matrix().to_4x4()
    orig_inv = (Matrix.Translation(orig_origin) @ orig_rot).inverted()

    def place_sword(obj, grip_world, blade_dir, flat_normal_hint, scale=1.0, grip_offset_z=-0.10):
        sx, sy, sz = (scale, scale, scale) if isinstance(scale, (int, float)) else tuple(scale)
        z_ax = Vector(blade_dir).normalized()
        x_ax = Vector(flat_normal_hint).cross(z_ax)
        if x_ax.length < 1e-4:
            x_ax = Vector((1.0, 0.0, 0.0)).cross(z_ax)
        x_ax.normalize()
        y_ax = z_ax.cross(x_ax).normalized()
        rot4 = Matrix((
            (x_ax.x, y_ax.x, z_ax.x, 0.0),
            (x_ax.y, y_ax.y, z_ax.y, 0.0),
            (x_ax.z, y_ax.z, z_ax.z, 0.0),
            (0.0,    0.0,    0.0,    1.0),
        ))
        origin_world = Vector(grip_world) - (rot4.to_3x3() @ Vector((0.0, 0.0, grip_offset_z * sz)))
        obj.matrix_world = Matrix.Translation(origin_world) @ rot4 @ Matrix.Diagonal((sx, sy, sz, 1.0)) @ orig_inv

    dirs = DIRS_LIST
    cols_order = COLS_ORDER

    # --- GROUP A: 4 Directions x 6 Poses ---
    scene.render.resolution_x = SPRITE_W * SUPERSAMPLE
    scene.render.resolution_y = SPRITE_H * SUPERSAMPLE
    scene.render.resolution_percentage = 100

    for row_idx, (dir_name, angle_deg) in enumerate(dirs):
        light_vec = set_ortho_camera(cam_obj, angle_deg, ortho_scale=2.38, target_z=1.04)
        set_toon_light_dir(toon_nodes, light_vec)

        for col_idx, p_name in enumerate(cols_order):
            apply_pose(arm_obj, poses_turn[p_name])
            if p_name == "atk0":
                sword_obj.hide_render = False
                pb_fore = arm_obj.pose.bones["Forearm.R"]
                hand_world = arm_obj.matrix_world @ pb_fore.tail
                place_sword(sword_obj, hand_world, (0.38, -0.74, 0.54), (1.0, 0.0, 0.0), scale=(1.35, 1.45, 0.72), grip_offset_z=-0.10)
            else:
                sword_obj.hide_render = True

            raw_path = os.path.join(RAW_DIR, f"{dir_name}_{p_name}.png")
            scene.render.filepath = raw_path
            bpy.ops.render.render(write_still=True)

    # --- GROUP B: Heroic Sword-Riding Flying Pose (fly0, fly1 @ 68x50) ---
    hand_sword_data = sword_obj.data.copy()
    hand_sword = bpy.data.objects.new("Prop_FlyHandSword", hand_sword_data)
    scene.collection.objects.link(hand_sword)

    scene.render.resolution_x = FLY_W * SUPERSAMPLE
    scene.render.resolution_y = FLY_H * SUPERSAMPLE

    cam_dir_fly = Vector((-math.sin(math.radians(52)), -math.cos(math.radians(52)), 0.24)).normalized()
    tgt_fly = Vector((0.0, 0.0, 1.08))
    cam_obj.data.type = "ORTHO"
    cam_obj.data.ortho_scale = 2.92
    cam_obj.location = tgt_fly + cam_dir_fly * 6.0
    cam_obj.rotation_euler = (tgt_fly - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    cam_mat = cam_obj.rotation_euler.to_matrix()
    set_toon_light_dir(toon_nodes, (cam_mat @ Vector((-0.55, 0.75, 0.85))).normalized())

    for fi, lift in enumerate((0.0, 0.024)):
        fly_pose = {
            "Pelvis": {"rot": (6.0, -8.0, -16.0), "loc": (0.0, 0.0, 0.14 + lift)},
            "Spine": {"rot": (9.0, -4.0, 12.0), "scale": (1.06, 1.06, 1.00)},
            "Head": {"rot": (-4.0, 2.0, 20.0), "scale": (1.20, 1.20, 1.20)},
            "UpperArm.R": {"rot": (22.0, 52.0, 10.0)},
            "Forearm.R": {"rot": (-12.0, 8.0, 0.0)},
            "UpperArm.L": {"rot": (-38.0, -14.0, -24.0)},
            "Forearm.L": {"rot": (-86.0, 10.0, 28.0)},
            "Thigh.R": {"rot": (-22.0, 22.0, 0.0)},
            "Shin.R": {"rot": (38.0, 0.0, 0.0)},
            "Thigh.L": {"rot": (14.0, -24.0, 0.0)},
            "Shin.L": {"rot": (24.0, 0.0, 0.0)},
        }
        apply_pose(arm_obj, fly_pose)

        pb_sr = arm_obj.pose.bones["Shin.R"]
        pb_sl = arm_obj.pose.bones["Shin.L"]
        foot_r = arm_obj.matrix_world @ pb_sr.tail
        foot_l = arm_obj.matrix_world @ pb_sl.tail
        foot_mid = (foot_r + foot_l) * 0.5
        foot_z = min(foot_r.z, foot_l.z)
        sword_obj.hide_render = False
        place_sword(sword_obj, Vector((foot_mid.x, foot_mid.y, foot_z - 0.075)), (0.62, -0.78, -0.10), (0.0, 0.0, 1.0), scale=(2.15, 2.30, 1.72), grip_offset_z=0.30)

        pb_fr = arm_obj.pose.bones["Forearm.R"]
        hand_r = arm_obj.matrix_world @ pb_fr.tail
        hand_sword.hide_render = False
        place_sword(hand_sword, hand_r, (-0.54, 0.68, 0.48), (0.0, 0.0, 1.0), scale=(1.35, 1.45, 0.88), grip_offset_z=-0.10)

        raw_path = os.path.join(RAW_DIR, f"fly{fi}.png")
        scene.render.filepath = raw_path
        bpy.ops.render.render(write_still=True)

    hand_sword.hide_render = True
    sword_obj.hide_render = True

    # --- GROUP C: Close-Up 3/4 Pixel Portrait (64x64) ---
    apply_pose(arm_obj, {"Head": {"scale": (1.0, 1.0, 1.0)}})
    cam_obj.data.type = "PERSP"
    cam_obj.data.lens = 95.0
    loc_p = Vector((-0.24, -1.34, 1.62))
    tgt_p = Vector((0.00, 0.00, 1.61))
    cam_obj.location = loc_p
    cam_obj.rotation_euler = (tgt_p - loc_p).to_track_quat("-Z", "Y").to_euler()
    set_toon_light_dir(toon_nodes, (-0.38, -0.82, 0.44))

    scene.render.resolution_x = PORT_W * SUPERSAMPLE
    scene.render.resolution_y = PORT_H * SUPERSAMPLE
    raw_port = os.path.join(RAW_DIR, "portrait.png")
    scene.render.filepath = raw_port
    bpy.ops.render.render(write_still=True)

    try:
        pack_pixel_spritesheet()
    except ModuleNotFoundError:
        py_bin = shutil.which("python3") or "python3"
        subprocess.run([py_bin, os.path.abspath(__file__), "--pack-only"], check=True)


def pack_pixel_spritesheet():
    global Image, ImageDraw
    from PIL import Image, ImageDraw

    os.makedirs(OUT_DIR, exist_ok=True)
    sheet = Image.new("RGBA", (240, 256), (0, 0, 0, 0))

    for row_idx, (dir_name, _) in enumerate(DIRS_LIST):
        for col_idx, p_name in enumerate(COLS_ORDER):
            raw_path = os.path.join(RAW_DIR, f"{dir_name}_{p_name}.png")
            pix = pixelize_sprite(raw_path, SPRITE_W, SPRITE_H, n_colors=48, add_outline=True)
            sheet.paste(pix, (col_idx * SPRITE_W, row_idx * SPRITE_H))

    for fi in range(2):
        raw_path = os.path.join(RAW_DIR, f"fly{fi}.png")
        pix_fly = pixelize_sprite(raw_path, FLY_W, FLY_H, n_colors=52, add_outline=True)
        sheet.paste(pix_fly, (fi * FLY_W, 192))

    raw_port = os.path.join(RAW_DIR, "portrait.png")
    pix_port = pixelize_portrait(raw_port, PORT_W, PORT_H, n_colors=48)
    sheet.paste(pix_port, (136, 192))

    sheet_path = os.path.join(OUT_DIR, "thanh_van_kiem_tien_spritesheet.png")
    sheet.save(sheet_path, format="PNG", optimize=True)

    # Build 3x zoomed labeled showcase PNG for direct visual verification!
    scale = 3
    show_w, show_h = 240 * scale, 280 * scale
    showcase = Image.new("RGBA", (show_w, show_h), (14, 21, 36, 255))
    sheet_bg = Image.new("RGBA", (240, 256), (14, 21, 36, 255))
    sheet_bg.alpha_composite(sheet)
    showcase.paste(sheet_bg.resize((240 * scale, 256 * scale), Image.Resampling.NEAREST), (0, 20 * scale))

    draw = ImageDraw.Draw(showcase)
    for col_idx, cname in enumerate(COLS_ORDER):
        draw.text((col_idx * SPRITE_W * scale + 6, 8), cname, fill=(255, 227, 122, 255))
    for row_idx, (dname, _) in enumerate(DIRS_LIST):
        draw.text((4, (row_idx * SPRITE_H + 22) * scale), dname, fill=(125, 248, 255, 255))
    draw.text((6, 212 * scale - 16), "fly0 / fly1 (68x50) + portrait (64x64)", fill=(255, 227, 122, 255))

    showcase_path = os.path.join(OUT_DIR, "thanh_van_kiem_tien_pixel_showcase.png")
    showcase.save(showcase_path, format="PNG", optimize=True)

    print("@@JSON@@" + json.dumps({
        "ok": True,
        "spritesheet": sheet_path,
        "showcase": showcase_path,
        "sheet_bytes": os.path.getsize(sheet_path),
        "sheet_size": [240, 256],
    }))


if __name__ == "__main__":
    if PACK_ONLY:
        pack_pixel_spritesheet()
    else:
        main()
