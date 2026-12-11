#!/usr/bin/env python3
"""
Procedural Blender 5.3 Character Generator — Thanh Vân Kiếm Tiên
Generates:
  - thanh_van_kiem_tien.blend (clean 4-collection modular character & flying sword)
  - Optional 7 Cycles CPU verification renders (--render)

Coordinate contract:
  - Right-handed Blender Z-up, 1 unit = 1 meter
  - Character faces -Y (-X = character right / viewer left, +X = character left / viewer right)
  - Boot soles resting cleanly at Z = 0.000 m, skull crown at Z ≈ 1.78 m (~7.1 heads tall)
  - Applied rotation & scale, clean UVs, outward normals, glTF-compatible Principled BSDF materials
"""

import argparse
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


# =============================================================================
# 1. COLOR & MATERIAL HELPERS (Blender 5.3 Principled BSDF, glTF-compatible)
# =============================================================================

def srgb_to_linear(c):
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(hex_str, alpha=1.0):
    h = hex_str.lstrip("#")
    r = srgb_to_linear(int(h[0:2], 16) / 255.0)
    g = srgb_to_linear(int(h[2:4], 16) / 255.0)
    b = srgb_to_linear(int(h[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def set_socket(bsdf, name, value):
    if name in bsdf.inputs:
        bsdf.inputs[name].default_value = value


def make_material(
    name,
    base_hex,
    roughness=0.55,
    metallic=0.0,
    specular=0.5,
    sheen=0.0,
    coat=0.0,
    coat_roughness=0.1,
    subsurface=0.0,
    emission_hex=None,
    emission_strength=0.0,
):
    mat = bpy.data.materials.new(name=name)
    rgba = hex_rgba(base_hex)
    mat.diffuse_color = rgba
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if out is None:
            out = nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    set_socket(bsdf, "Base Color", rgba)
    set_socket(bsdf, "Roughness", roughness)
    set_socket(bsdf, "Metallic", metallic)
    set_socket(bsdf, "Specular IOR Level", specular)
    set_socket(bsdf, "Sheen Weight", sheen)
    set_socket(bsdf, "Coat Weight", coat)
    set_socket(bsdf, "Coat Roughness", coat_roughness)
    if subsurface > 0.0:
        set_socket(bsdf, "Subsurface Weight", subsurface)
        set_socket(bsdf, "Subsurface Scale", 0.012)
    if emission_hex and emission_strength > 0.0:
        set_socket(bsdf, "Emission Color", hex_rgba(emission_hex))
        set_socket(bsdf, "Emission Strength", emission_strength)
    return mat


def create_materials():
    """Refined palette calibrated to match Wandering Sword Thanh Van Kiem Tien artwork."""
    return {
        "skin": make_material("M_Skin", "#EBC09B", roughness=0.55, specular=0.30, subsurface=0.06),
        "skin_lip": make_material("M_Skin_Lip", "#B8725E", roughness=0.52, specular=0.25, subsurface=0.10),
        "sclera": make_material("M_Eye_Sclera", "#F4F6F6", roughness=0.15, coat=0.6, coat_roughness=0.05),
        "iris_cyan": make_material(
            "M_Eye_Iris_Cyan", "#2B8E8A", roughness=0.10, coat=0.85, coat_roughness=0.04,
            emission_hex="#46B8B0", emission_strength=0.35,
        ),
        "iris_bright": make_material(
            "M_Eye_Iris_Bright", "#6CEFD9", roughness=0.08, coat=0.9, coat_roughness=0.04,
            emission_hex="#6CEFD9", emission_strength=0.75,
        ),
        "pupil": make_material("M_Eye_Pupil", "#111C20", roughness=0.08, coat=0.9, coat_roughness=0.03),
        "catchlight": make_material(
            "M_Eye_Catchlight", "#FFFFFF", roughness=0.05, emission_hex="#FFFFFF", emission_strength=1.2,
        ),
        "brows": make_material("M_Brows_Lashes", "#161522", roughness=0.62, specular=0.18),
        "hair": make_material("M_Hair_Indigo", "#1E2133", roughness=0.44, specular=0.32, sheen=0.22),
        "hair_dark": make_material("M_Hair_IndigoDark", "#141624", roughness=0.48, specular=0.28),
        "hanfu_ivory": make_material("M_Hanfu_Ivory", "#E6E6DF", roughness=0.76, sheen=0.22),
        "sleeve_white": make_material("M_Sleeve_White", "#DFE4DC", roughness=0.70, sheen=0.30),
        "sleeve_lining": make_material("M_Sleeve_TealLining", "#4D8392", roughness=0.64, sheen=0.30),
        "robe_teal": make_material("M_Robe_JadeTeal", "#3C7182", roughness=0.58, sheen=0.35),
        "ribbon_cyan": make_material("M_Ribbon_Cyan", "#68A7B8", roughness=0.45, sheen=0.50),
        "sash_navy": make_material("M_Sash_DeepNavy", "#2F4854", roughness=0.66, sheen=0.22),
        "bracer_dark": make_material("M_Bracer_DarkSlate", "#33444A", roughness=0.52, metallic=0.08),
        "trousers_dark": make_material("M_Trousers_DarkSlate", "#202938", roughness=0.80, sheen=0.10),
        "boot_upper": make_material("M_Boot_Charcoal", "#2D313C", roughness=0.48, coat=0.15),
        "boot_sole": make_material("M_Boot_Sole", "#98A0A4", roughness=0.75),
        "gold": make_material("M_Antique_Gold", "#C8AE7D", roughness=0.28, metallic=0.88),
        "gold_bright": make_material("M_Antique_GoldBright", "#D6BC84", roughness=0.28, metallic=0.88),
        "gold_brocade": make_material("M_Gold_Brocade", "#DEC482", roughness=0.42, metallic=0.36, sheen=0.45),
        "jade": make_material("M_Emerald_Jade", "#56B898", roughness=0.18, coat=0.45, subsurface=0.32),
        "jade_crown": make_material("M_Jade_CrownTeal", "#4F847E", roughness=0.24, coat=0.35, subsurface=0.20),
        "tassel_teal": make_material("M_Tassel_JadeTeal", "#4A9A8E", roughness=0.55, sheen=0.45),
        "scabbard_dark": make_material("M_Scabbard_Lacquer", "#0E1221", roughness=0.28, coat=0.55, coat_roughness=0.12),
        "baldric": make_material("M_Baldric_Strap", "#1E2534", roughness=0.62),
        "sword_core": make_material(
            "M_Sword_BladeCore", "#BDF1E0", roughness=0.12, metallic=0.15, coat=0.6,
            emission_hex="#BDF1E0", emission_strength=3.6,
        ),
        "sword_edge": make_material(
            "M_Sword_BladeEdge", "#5EB7AA", roughness=0.15, metallic=0.25, coat=0.5,
            emission_hex="#6DB6B0", emission_strength=2.6,
        ),
        "sword_hilt": make_material("M_Sword_Hilt", "#233C46", roughness=0.58, sheen=0.15),
    }


# =============================================================================
# 2. GEOMETRY & BMESH UTILITIES (All-Quad, Clean Normals, Clean UVs)
# =============================================================================

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_or_create_collection(name, parent=None):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    if parent is None:
        bpy.context.scene.collection.children.link(col)
    else:
        parent.children.link(col)
    return col


def link_object(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def assign_mat_index(obj, mat):
    for i, m in enumerate(obj.data.materials):
        if m == mat:
            return i
    obj.data.materials.append(mat)
    return len(obj.data.materials) - 1


def create_mesh_obj(name, bm, col, mat=None, smooth=True):
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges)
    # Triangulate any accidental n-gons (>4 sides)
    ngons = [f for f in bm.faces if len(f.verts) > 4]
    if ngons:
        bmesh.ops.triangulate(bm, faces=ngons)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    link_object(obj, col)
    if mat is not None:
        obj.data.materials.append(mat)
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.update()
    return obj


def add_loft_to_bm(bm, rings, mat_idx=0, cap_start=True, cap_end=True, closed_u=True):
    """
    Create a clean quad loft surface from a list of rings (each ring is a list of Vector(x,y,z)).
    All rings must have the same vertex count N >= 3.
    Caps use a center pole (triangles, never n-gons) so zero n-gons exist.
    """
    n = len(rings[0])
    v_rings = []
    for ring in rings:
        v_rings.append([bm.verts.new(Vector(p)) for p in ring])

    for r in range(len(v_rings) - 1):
        r0 = v_rings[r]
        r1 = v_rings[r + 1]
        u_count = n if closed_u else n - 1
        for i in range(u_count):
            j = (i + 1) % n
            try:
                f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
                f.material_index = mat_idx
            except ValueError:
                pass

    if cap_start and closed_u:
        center = sum((v.co for v in v_rings[0]), Vector()) / n
        vc = bm.verts.new(center)
        for i in range(n):
            j = (i + 1) % n
            try:
                f = bm.faces.new((vc, v_rings[0][j], v_rings[0][i]))
                f.material_index = mat_idx
            except ValueError:
                pass

    if cap_end and closed_u:
        center = sum((v.co for v in v_rings[-1]), Vector()) / n
        vc = bm.verts.new(center)
        for i in range(n):
            j = (i + 1) % n
            try:
                f = bm.faces.new((vc, v_rings[-1][i], v_rings[-1][j]))
                f.material_index = mat_idx
            except ValueError:
                pass

    return v_rings


def add_thick_sheet_to_bm(bm, grid_rows, thickness=0.006, mat_idx=0, inner_mat_idx=None, rim_mat_idx=None):
    """
    Build a closed, watertight, manifold thick cloth panel from a 2D grid of points:
    grid_rows[r][c] = Vector(x, y, z).
    Offsets along smoothed vertex normals by +/- thickness/2 (or outward 0, inward -thickness)
    so it has zero z-fighting and zero open boundary edges.
    """
    if inner_mat_idx is None:
        inner_mat_idx = mat_idx
    if rim_mat_idx is None:
        rim_mat_idx = mat_idx

    R = len(grid_rows)
    C = len(grid_rows[0])

    # Compute smooth normals at each grid node
    normals = [[Vector((0, 0, 0)) for _ in range(C)] for _ in range(R)]
    for r in range(R):
        for c in range(C):
            p = Vector(grid_rows[r][c])
            du = (Vector(grid_rows[r][min(c + 1, C - 1)]) - Vector(grid_rows[r][max(c - 1, 0)]))
            dv = (Vector(grid_rows[min(r + 1, R - 1)][c]) - Vector(grid_rows[max(r - 1, 0)][c]))
            n = du.cross(dv)
            if n.length < 1e-8:
                n = Vector((0, -1, 0))
            else:
                n.normalize()
            normals[r][c] = n

    outer = [[bm.verts.new(Vector(grid_rows[r][c]) + normals[r][c] * (thickness * 0.5)) for c in range(C)] for r in range(R)]
    inner = [[bm.verts.new(Vector(grid_rows[r][c]) - normals[r][c] * (thickness * 0.5)) for c in range(C)] for r in range(R)]

    for r in range(R - 1):
        for c in range(C - 1):
            try:
                f1 = bm.faces.new((outer[r][c], outer[r][c + 1], outer[r + 1][c + 1], outer[r + 1][c]))
                f1.material_index = mat_idx
            except ValueError:
                pass
            try:
                f2 = bm.faces.new((inner[r][c], inner[r + 1][c], inner[r + 1][c + 1], inner[r][c + 1]))
                f2.material_index = inner_mat_idx
            except ValueError:
                pass

    # Stitch all 4 borders so sheet is completely watertight
    for c in range(C - 1):
        try:
            f = bm.faces.new((outer[0][c], inner[0][c], inner[0][c + 1], outer[0][c + 1]))
            f.material_index = rim_mat_idx
        except ValueError:
            pass
        try:
            f = bm.faces.new((outer[R - 1][c], outer[R - 1][c + 1], inner[R - 1][c + 1], inner[R - 1][c]))
            f.material_index = rim_mat_idx
        except ValueError:
            pass

    for r in range(R - 1):
        try:
            f = bm.faces.new((outer[r][0], outer[r + 1][0], inner[r + 1][0], inner[r][0]))
            f.material_index = rim_mat_idx
        except ValueError:
            pass
        try:
            f = bm.faces.new((outer[r][C - 1], inner[r][C - 1], inner[r + 1][C - 1], outer[r + 1][C - 1]))
            f.material_index = rim_mat_idx
        except ValueError:
            pass


def add_tube_along_path(bm, points, radii, sides=8, flat_y=1.0, mat_idx=0, cap_start=True, cap_end=True, diamond=False, closed_path=False):
    """
    Sweep a clean closed tube (circular, flattened almond, or diamond hair strand) along 3D path points.
    Set closed_path=True for closed loops (no duplicate end point needed, zero internal cap faces).
    """
    rings = []
    prev_up = Vector((0, 0, 1))
    n_pts = len(points)
    for idx, p in enumerate(points):
        p = Vector(p)
        if closed_path:
            p_prev = Vector(points[(idx - 1) % n_pts])
            p_next = Vector(points[(idx + 1) % n_pts])
            tangent = (p_next - p_prev).normalized()
        elif idx == 0:
            tangent = (Vector(points[1]) - p).normalized()
        elif idx == n_pts - 1:
            tangent = (p - Vector(points[idx - 1])).normalized()
        else:
            tangent = (Vector(points[idx + 1]) - Vector(points[idx - 1])).normalized()

        if abs(tangent.dot(prev_up)) > 0.96:
            ref = Vector((1, 0, 0))
        else:
            ref = prev_up
        side = tangent.cross(ref).normalized()
        up = side.cross(tangent).normalized()
        prev_up = up

        rx = radii[idx]
        ry = rx * flat_y
        ring = []
        for s in range(sides):
            ang = 2.0 * math.pi * s / sides
            cx = math.cos(ang)
            cy = math.sin(ang)
            if diamond:
                # Crisp anime hair lock silhouette: pinched horizontal edges, subtle central ridge
                cx = math.copysign(abs(cx) ** 0.82, cx)
                cy = math.copysign(abs(cy) ** 1.15, cy)
            ring.append(p + side * (cx * rx) + up * (cy * ry))
        rings.append(ring)

    if closed_path:
        v_rings = add_loft_to_bm(bm, rings, mat_idx=mat_idx, cap_start=False, cap_end=False, closed_u=True)
        n = len(v_rings[0])
        r0 = v_rings[-1]
        r1 = v_rings[0]
        for i in range(n):
            j = (i + 1) % n
            try:
                f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
                f.material_index = mat_idx
            except ValueError:
                pass
    else:
        add_loft_to_bm(bm, rings, mat_idx=mat_idx, cap_start=cap_start, cap_end=cap_end, closed_u=True)


def add_ellipsoid_to_bm(bm, center, radii, u_seg=16, v_seg=12, rot_euler=(0, 0, 0), mat_idx=0):
    """Add a clean quad-dominant UV ellipsoid to bm."""
    cx, cy, cz = center
    rx, ry, rz = radii
    rot = Euler(rot_euler, "XYZ").to_matrix()
    rings = []
    for iv in range(1, v_seg):
        phi = math.pi * iv / v_seg - math.pi * 0.5
        cp = math.cos(phi)
        sp = math.sin(phi)
        ring = []
        for iu in range(u_seg):
            th = 2.0 * math.pi * iu / u_seg
            local = Vector((rx * cp * math.cos(th), ry * cp * math.sin(th), rz * sp))
            ring.append(Vector((cx, cy, cz)) + rot @ local)
        rings.append(ring)

    v_rings = add_loft_to_bm(bm, rings, mat_idx=mat_idx, cap_start=False, cap_end=False, closed_u=True)
    vb = bm.verts.new(Vector((cx, cy, cz)) + rot @ Vector((0, 0, -rz)))
    vt = bm.verts.new(Vector((cx, cy, cz)) + rot @ Vector((0, 0, rz)))
    for iu in range(u_seg):
        j = (iu + 1) % u_seg
        f1 = bm.faces.new((vb, v_rings[0][j], v_rings[0][iu]))
        f1.material_index = mat_idx
        f2 = bm.faces.new((vt, v_rings[-1][iu], v_rings[-1][j]))
        f2.material_index = mat_idx


def add_torus_to_bm(bm, center, major_r, minor_r, u_seg=24, v_seg=12, rot_euler=(0, 0, 0), mat_idx=0, flat_z=1.0):
    rot = Euler(rot_euler, "XYZ").to_matrix()
    c = Vector(center)
    rings = []
    for iu in range(u_seg):
        th = 2.0 * math.pi * iu / u_seg
        ct, st = math.cos(th), math.sin(th)
        ring = []
        for iv in range(v_seg):
            ph = 2.0 * math.pi * iv / v_seg
            cp, sp = math.cos(ph), math.sin(ph)
            r = major_r + minor_r * cp
            local = Vector((r * ct, r * st, minor_r * sp * flat_z))
            ring.append(c + rot @ local)
        rings.append(ring)

    v_rings = [[bm.verts.new(p) for p in ring] for ring in rings]
    for iu in range(u_seg):
        inext = (iu + 1) % u_seg
        for iv in range(v_seg):
            jnext = (iv + 1) % v_seg
            f = bm.faces.new((v_rings[iu][iv], v_rings[inext][iv], v_rings[inext][jnext], v_rings[iu][jnext]))
            f.material_index = mat_idx


def add_subsurf(obj, levels=1, render_levels=2):
    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = levels
    mod.render_levels = render_levels
    return mod


def apply_all_modifiers_and_uv(obj):
    """Apply modifiers, clean topology, apply transforms, and generate clean non-overlapping UVs."""
    bpy.context.view_layer.update()
    with bpy.context.temp_override(
        object=obj, active_object=obj, selected_objects=[obj], selected_editable_objects=[obj]
    ):
        for m in list(obj.modifiers):
            bpy.ops.object.modifier_apply(modifier=m.name)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    # Clean up mesh after modifier application (use tight dist=1e-5 so distinct hair strands never weld!)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges)
    ngons = [f for f in bm.faces if len(f.verts) > 4]
    if ngons:
        bmesh.ops.triangulate(bm, faces=ngons)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.loops.layers.uv.verify()
    bm.to_mesh(obj.data)
    bm.free()

    # Run Blender's Smart UV Project for clean, non-overlapping 0..1 UVs
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.02, area_weight=0.0, correct_aspect=True, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    obj.select_set(False)

    obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
    obj.data.update()


# =============================================================================
# 3. COLLECTION 01_Body_Head — Sculpted Stylized Xianxia Male Head, Eyes, Body
# =============================================================================

def build_head_face(col, mats):
    """
    Sculpted handsome anime/xianxia male head + well-proportioned shorter muscular neck
    (collar base Z=1.448, chin Z=1.532, crown Z=1.762).
    """
    bm = bmesh.new()
    u_seg = 28
    rings = []

    # (z, rx, ry_front, ry_back, y_offset, chin_sharpness, jaw_taper)
    profile = [
        (1.365, 0.120, 0.084, 0.078, 0.006, 0.00, 0.00),  # deep upper chest behind Y-collar (zero seam!)
        (1.408, 0.088, 0.068, 0.066, 0.007, 0.00, 0.00),  # collarbone neck root fade
        (1.446, 0.058, 0.055, 0.056, 0.008, 0.00, 0.00),  # lower neck transition
        (1.482, 0.054, 0.053, 0.054, 0.008, 0.00, 0.00),  # mid neck (athletic, zero seam)
        (1.512, 0.051, 0.052, 0.051, 0.006, 0.00, 0.00),  # upper neck under jaw
        (1.524, 0.044, 0.080, 0.052, -0.001, 0.25, 0.14), # chin underside undercut
        (1.534, 0.044, 0.095, 0.062, -0.004, 0.28, 0.14), # chin tip (sharp V-tapered jaw)
        (1.550, 0.060, 0.098, 0.074, -0.004, 0.18, 0.08), # lower jaw
        (1.566, 0.071, 0.100, 0.083, -0.004, 0.10, 0.04), # mouth line / crisp jaw angle
        (1.580, 0.084, 0.101, 0.090, -0.003, 0.05, 0.02), # philtrum / upper lip
        (1.592, 0.087, 0.102, 0.096, -0.003, 0.02, 0.00), # nose underside plane
        (1.601, 0.090, 0.102, 0.100, -0.002, 0.00, 0.00), # nose tip level
        (1.612, 0.092, 0.101, 0.104, -0.002, 0.00, 0.00), # cheekbones
        (1.623, 0.092, 0.100, 0.107, -0.001, 0.00, 0.00), # eye center / mid bridge
        (1.637, 0.091, 0.100, 0.109,  0.000, 0.00, 0.00), # upper orbit / nasion
        (1.656, 0.091, 0.103, 0.111,  0.002, 0.00, 0.00), # brow ridge
        (1.684, 0.089, 0.099, 0.110,  0.005, 0.00, 0.00), # forehead
        (1.714, 0.082, 0.089, 0.104,  0.008, 0.00, 0.00), # upper forehead
        (1.740, 0.065, 0.069, 0.085,  0.010, 0.00, 0.00), # upper cranium
        (1.762, 0.035, 0.037, 0.046,  0.011, 0.00, 0.00), # crown
    ]

    for z, rx, ry_f, ry_b, y_off, chin_s, jaw_t in profile:
        ring = []
        for i in range(u_seg):
            th = 2.0 * math.pi * i / u_seg
            cx = math.cos(th)
            sy = math.sin(th)
            ry = ry_f if sy < 0 else ry_b
            x = cx * rx
            y = sy * ry + y_off

            if sy < 0 and chin_s > 0:
                front_w = (-sy) ** 2.0
                y -= chin_s * 0.016 * front_w
                x *= 1.0 - jaw_t * (1.0 - front_w) * 0.45

            # Orbital eye sockets at Z ≈ 1.606..1.645
            if sy < -0.55 and 1.604 <= z <= 1.645:
                z_w = math.exp(-((z - 1.622) / 0.014) ** 2)
                for side_x in (-0.031, 0.031):
                    x_w = math.exp(-((x - side_x) / 0.019) ** 2)
                    y += 0.010 * z_w * x_w

            # Sharp slender straight anime nose ridge & clean shaded tip (Z=1.588..1.638)
            if sy < -0.75 and 1.586 <= z <= 1.640:
                x_w = math.exp(-(x / 0.0054) ** 2)
                if z < 1.598:
                    z_w = math.exp(-((z - 1.598) / 0.0046) ** 2)
                else:
                    z_w = math.exp(-((z - 1.599) / 0.023) ** 2)
                y -= 0.034 * x_w * z_w

            # Crisp mouth contour + lower-lip shadow crease (Z=1.552..1.582)
            if sy < -0.75 and 1.550 <= z <= 1.584:
                x_w = math.exp(-(x / 0.023) ** 2)
                upper_lip = math.exp(-((z - 1.572) / 0.0042) ** 2)
                mouth_groove = math.exp(-((z - 1.566) / 0.0026) ** 2)
                lower_lip = math.exp(-((z - 1.560) / 0.0042) ** 2)
                dimple_crease = math.exp(-((z - 1.554) / 0.0028) ** 2)
                y -= (0.0054 * upper_lip - 0.0050 * mouth_groove + 0.0054 * lower_lip - 0.0045 * dimple_crease) * x_w

            ring.append(Vector((x, y, z)))
        rings.append(ring)

    add_loft_to_bm(bm, rings, mat_idx=0, cap_start=True, cap_end=True)

    # Sculpted ears neatly tucked into temples
    for sx in (-1.0, 1.0):
        add_ellipsoid_to_bm(
            bm,
            center=(sx * 0.090, 0.010, 1.620),
            radii=(0.010, 0.017, 0.027),
            u_seg=10,
            v_seg=8,
            rot_euler=(0.12, sx * -0.18, sx * -0.25),
            mat_idx=0,
        )

    # Serene closed anime mouth curve (slightly upturned corners) + delicate nose-tip shadow mark
    lip_pts = [
        (-0.023, -0.097, 1.568),
        (-0.011, -0.102, 1.566),
        ( 0.000, -0.104, 1.566),
        ( 0.011, -0.102, 1.566),
        ( 0.023, -0.097, 1.568),
    ]
    add_tube_along_path(bm, lip_pts, [0.0008, 0.0017, 0.0019, 0.0017, 0.0008], sides=6, flat_y=0.52, mat_idx=1)

    # Delicate anime nose-tip underside accent anchored cleanly into the nose underside
    nose_tip_pts = [
        (-0.0045, -0.111, 1.597),
        ( 0.0000, -0.127, 1.596),
        ( 0.0045, -0.111, 1.597),
    ]
    add_tube_along_path(bm, nose_tip_pts, [0.0011, 0.0015, 0.0011], sides=5, flat_y=0.62, mat_idx=1)

    obj = create_mesh_obj("Head_Face", bm, col, mat=mats["skin"])
    obj.data.materials.append(mats["skin_lip"])
    add_subsurf(obj, levels=1, render_levels=1)
    return obj


def build_eyes_and_brows(col, mats):
    """
    Sharp, expressive emerald-cyan anime male eyes aligned cleanly with Z=1.622 head geometry.
    """
    bm = bmesh.new()
    for sx in (-1.0, 1.0):
        ex = sx * 0.031
        ey = -0.087
        ez = 1.622
        yaw = sx * -0.23
        tilt = sx * 0.09

        add_ellipsoid_to_bm(
            bm, (ex, ey, ez), (0.0230, 0.012, 0.0102),
            u_seg=14, v_seg=10, rot_euler=(0.0, tilt, yaw), mat_idx=0,
        )
        add_ellipsoid_to_bm(
            bm, (ex + sx * -0.001, ey - 0.0096, ez - 0.0004), (0.0116, 0.0042, 0.0090),
            u_seg=14, v_seg=8, rot_euler=(0.0, tilt, yaw), mat_idx=1,
        )
        add_ellipsoid_to_bm(
            bm, (ex + sx * -0.001, ey - 0.0124, ez - 0.0036), (0.0078, 0.0025, 0.0038),
            u_seg=10, v_seg=6, rot_euler=(0.0, tilt, yaw), mat_idx=2,
        )
        add_ellipsoid_to_bm(
            bm, (ex + sx * -0.001, ey - 0.0130, ez + 0.0008), (0.0055, 0.0024, 0.0052),
            u_seg=10, v_seg=6, rot_euler=(0.0, tilt, yaw), mat_idx=3,
        )
        add_ellipsoid_to_bm(
            bm, (ex + sx * -0.0044, ey - 0.0144, ez + 0.0032), (0.0024, 0.0015, 0.0022),
            u_seg=8, v_seg=6, rot_euler=(0.0, tilt, yaw), mat_idx=4,
        )

    eyes_obj = create_mesh_obj("Eyes_L_R", bm, col, mat=mats["sclera"])
    eyes_obj.data.materials.append(mats["iris_cyan"])
    eyes_obj.data.materials.append(mats["iris_bright"])
    eyes_obj.data.materials.append(mats["pupil"])
    eyes_obj.data.materials.append(mats["catchlight"])

    bm_b = bmesh.new()
    for sx in (-1.0, 1.0):
        lash_pts = [
            (sx * 0.010, -0.095, 1.622),
            (sx * 0.021, -0.099, 1.630),
            (sx * 0.034, -0.097, 1.632),
            (sx * 0.048, -0.090, 1.630),
            (sx * 0.058, -0.081, 1.629),
        ]
        add_tube_along_path(bm_b, lash_pts, [0.0018, 0.0038, 0.0044, 0.0038, 0.0020], sides=6, flat_y=0.52, mat_idx=0)

        crease_pts = [
            (sx * 0.013, -0.097, 1.634),
            (sx * 0.030, -0.098, 1.639),
            (sx * 0.049, -0.090, 1.637),
        ]
        add_tube_along_path(bm_b, crease_pts, [0.0008, 0.0011, 0.0008], sides=5, flat_y=0.50, mat_idx=0)

        lower_lash = [
            (sx * 0.021, -0.098, 1.615),
            (sx * 0.036, -0.095, 1.615),
            (sx * 0.052, -0.088, 1.619),
        ]
        add_tube_along_path(bm_b, lower_lash, [0.0009, 0.0014, 0.0012], sides=5, flat_y=0.50, mat_idx=0)

        brow_pts = [
            (sx * 0.009, -0.100, 1.642),
            (sx * 0.024, -0.102, 1.646),
            (sx * 0.039, -0.098, 1.651),
            (sx * 0.054, -0.088, 1.650),
            (sx * 0.064, -0.079, 1.648),
        ]
        add_tube_along_path(bm_b, brow_pts, [0.0046, 0.0058, 0.0054, 0.0042, 0.0020], sides=6, flat_y=0.46, mat_idx=0)

    brows_obj = create_mesh_obj("Eyebrows_Lashes", bm_b, col, mat=mats["brows"])
    return eyes_obj, brows_obj


def build_body_torso_hands(col, mats):
    """
    Internal torso/chest core tucked strictly below Z=1.455 inside Head_Face's lower neck
    (zero intersecting neck seam!) + poised relaxed arms + articulated 5-finger hands.
    """
    bm = bmesh.new()

    torso_profile = [
        (1.00, 0.115, 0.078, 0.005),
        (1.10, 0.112, 0.074, 0.005),
        (1.22, 0.132, 0.080, 0.006),
        (1.34, 0.145, 0.076, 0.006),
        (1.40, 0.155, 0.070, 0.007),
    ]
    rings = []
    for z, rx, ry, y_off in torso_profile:
        ring = []
        for i in range(16):
            th = 2.0 * math.pi * i / 16
            ring.append(Vector((math.cos(th) * rx, math.sin(th) * ry + y_off, z)))
        rings.append(ring)
    add_loft_to_bm(bm, rings, mat_idx=0, cap_start=True, cap_end=True)

    # Relaxed heroic arm stance tucked comfortably closer to waist/hips
    for sx in (-1.0, 1.0):
        arm_pts = [
            (sx * 0.155, 0.008, 1.402),
            (sx * 0.215, 0.010, 1.300),
            (sx * 0.275, 0.012, 1.180),  # elbow
            (sx * 0.328, -0.004, 1.065),
            (sx * 0.365, -0.018, 0.968), # wrist cuff exit
            (sx * 0.380, -0.024, 0.940), # seamless wrist-to-palm bridge
        ]
        add_tube_along_path(bm, arm_pts, [0.043, 0.038, 0.034, 0.031, 0.025, 0.021], sides=8, flat_y=0.88, mat_idx=0)

        palm_center = Vector((sx * 0.386, -0.026, 0.924))
        palm_euler = (0.16, sx * 0.20, sx * -0.10)
        palm_rot = Euler(palm_euler, "XYZ").to_matrix()
        add_ellipsoid_to_bm(
            bm, palm_center, (0.020, 0.023, 0.040),
            u_seg=10, v_seg=8,
            rot_euler=palm_euler,
            mat_idx=0,
        )

        # 4 articulated relaxed fingers with roots anchored deep inside palm
        for fi, (f_off_y, f_off_z, f_len, f_rad) in enumerate([
            (-0.012, -0.025, 0.066, 0.0066),
            (-0.004, -0.027, 0.072, 0.0068),
            ( 0.005, -0.026, 0.068, 0.0064),
            ( 0.012, -0.022, 0.055, 0.0056),
        ]):
            base = palm_center + palm_rot @ Vector((0.0, f_off_y, f_off_z))
            mid = base + palm_rot @ Vector((sx * 0.003, -0.005, -f_len * 0.50))
            tip = mid + palm_rot @ Vector((-sx * 0.004, -0.009, -f_len * 0.50))
            add_tube_along_path(bm, [base, mid, tip], [f_rad * 1.12, f_rad * 0.88, f_rad * 0.62], sides=6, mat_idx=0)

        t_base = palm_center + palm_rot @ Vector((-sx * 0.004, -0.013, 0.004))
        t_mid = palm_center + palm_rot @ Vector((-sx * 0.011, -0.028, -0.020))
        t_tip = palm_center + palm_rot @ Vector((-sx * 0.007, -0.036, -0.043))
        add_tube_along_path(bm, [t_base, t_mid, t_tip], [0.0088, 0.0072, 0.0054], sides=6, mat_idx=0)

    obj = create_mesh_obj("Body_Base_TorsoHands", bm, col, mat=mats["skin"])
    add_subsurf(obj, levels=1, render_levels=1)
    return obj


# =============================================================================
# 4. COLLECTION 02_Hair_Headpiece — Midnight-Indigo Hair, Jade Crown, Hairpin, Ribbons
# =============================================================================

def _add_hair_ribbon_sheet(bm, spine_pts, half_widths, out_dirs, thickness=0.008, n_col=5, mat_idx=0):
    """Build a sculpted curved anime hair lock sheet tapering cleanly to a >=4mm soft point."""
    rows = []
    for k, c in enumerate(spine_pts):
        c = Vector(c)
        if k == 0:
            tan = (Vector(spine_pts[1]) - c).normalized()
        elif k == len(spine_pts) - 1:
            tan = (c - Vector(spine_pts[-2])).normalized()
        else:
            tan = (Vector(spine_pts[k + 1]) - Vector(spine_pts[k - 1])).normalized()
        n_out = Vector(out_dirs[k]).normalized()
        side = tan.cross(n_out)
        if side.length < 1e-5:
            side = Vector((1.0, 0.0, 0.0))
        else:
            side.normalize()
        hw = max(0.0030, half_widths[k])
        row = []
        for ic in range(n_col):
            u = (ic / (n_col - 1)) * 2.0 - 1.0  # -1..1
            # Gentle convex arch across lock width for volumetric shine
            arch = (1.0 - u * u) * (hw * 0.28)
            row.append(c + side * (u * hw) + n_out * arch)
        rows.append(row)
    add_thick_sheet_to_bm(bm, rows, thickness=thickness, mat_idx=mat_idx)


def build_hair_and_headpiece(col, mats):
    DZ = -0.020

    # --- 4.1 Hair_Scalp_Crown ---
    bm_scalp = bmesh.new()
    scalp_profile = [
        (1.575 + DZ, 0.060, 0.050, 0.098, 0.024),
        (1.616 + DZ, 0.090, 0.068, 0.116, 0.018),
        (1.658 + DZ, 0.100, 0.082, 0.125, 0.014),
        (1.700 + DZ, 0.102, 0.096, 0.128, 0.012),
        (1.740 + DZ, 0.097, 0.099, 0.124, 0.014),
        (1.774 + DZ, 0.080, 0.085, 0.105, 0.016),
        (1.802 + DZ, 0.048, 0.054, 0.068, 0.018),
    ]
    rings = []
    u_seg = 24
    for z, rx, ry_f, ry_b, y_off in scalp_profile:
        ring = []
        for i in range(u_seg):
            th = 2.0 * math.pi * i / u_seg
            cx, sy = math.cos(th), math.sin(th)
            if sy < -0.25 and z < 1.71 + DZ:
                y = sy * (ry_f * 0.54) + 0.034
                x = cx * (rx * 0.96)
            else:
                ry = ry_f if sy < 0 else ry_b
                x = cx * rx
                y = sy * ry + y_off
                if abs(cx) < 0.18 and sy < 0 and z > 1.73 + DZ:
                    y += 0.005 * (1.0 - abs(cx) / 0.18)
            ring.append(Vector((x, y, z)))
        rings.append(ring)
    add_loft_to_bm(bm_scalp, rings, mat_idx=0, cap_start=True, cap_end=True)
    hair_scalp = create_mesh_obj("Hair_Scalp_Crown", bm_scalp, col, mat=mats["hair"])

    # --- 4.2 Hair_Bangs_SideLocks ---
    bm_bangs = bmesh.new()
    for sx in (-1.0, 1.0):
        pts_curtain = [
            (sx * 0.012, -0.084, 1.778 + DZ),
            (sx * 0.040, -0.108, 1.748 + DZ),
            (sx * 0.068, -0.109, 1.704 + DZ),
            (sx * 0.082, -0.098, 1.656 + DZ),
            (sx * 0.078, -0.090, 1.616 + DZ),
        ]
        dirs_curtain = [(sx * 0.25, -0.88, 0.35), (sx * 0.40, -0.88, 0.20), (sx * 0.62, -0.78, 0.05), (sx * 0.72, -0.68, -0.05), (sx * 0.68, -0.70, -0.08)]
        _add_hair_ribbon_sheet(bm_bangs, pts_curtain, [0.028, 0.033, 0.028, 0.018, 0.005], dirs_curtain, thickness=0.008, n_col=5, mat_idx=0)

        pts_temple = [
            (sx * 0.026, -0.072, 1.776 + DZ),
            (sx * 0.064, -0.092, 1.736 + DZ),
            (sx * 0.094, -0.082, 1.680 + DZ),
            (sx * 0.103, -0.064, 1.608 + DZ),
            (sx * 0.094, -0.064, 1.520 + DZ),
        ]
        dirs_temple = [(sx * 0.45, -0.80, 0.30), (sx * 0.72, -0.66, 0.12), (sx * 0.90, -0.42, 0.0), (sx * 0.94, -0.32, -0.05), (sx * 0.85, -0.45, -0.08)]
        _add_hair_ribbon_sheet(bm_bangs, pts_temple, [0.026, 0.032, 0.030, 0.022, 0.006], dirs_temple, thickness=0.009, n_col=5, mat_idx=0)

        pts_inner = [
            (sx * 0.011, -0.094, 1.766 + DZ),
            (sx * 0.032, -0.115, 1.730 + DZ),
            (sx * 0.052, -0.114, 1.688 + DZ),
            (sx * 0.054, -0.106, 1.648 + DZ),
        ]
        dirs_inner = [(sx * 0.20, -0.92, 0.25), (sx * 0.32, -0.94, 0.10), (sx * 0.48, -0.87, -0.04), (sx * 0.55, -0.82, -0.06)]
        _add_hair_ribbon_sheet(bm_bangs, pts_inner, [0.017, 0.020, 0.014, 0.004], dirs_inner, thickness=0.007, n_col=4, mat_idx=0)

        pts_wisp = [
            (sx * 0.007, -0.098, 1.758 + DZ),
            (sx * 0.015, -0.119, 1.724 + DZ),
            (sx * 0.019, -0.120, 1.692 + DZ),
            (sx * 0.012, -0.113, 1.664 + DZ),
        ]
        add_tube_along_path(
            bm_bangs, pts_wisp, [0.0085, 0.0095, 0.0070, 0.0022],
            sides=5, flat_y=0.38, mat_idx=0, diamond=True,
        )

        pts_cheek = [
            (sx * 0.068, -0.048, 1.745 + DZ),
            (sx * 0.102, -0.056, 1.675 + DZ),
            (sx * 0.108, -0.064, 1.592 + DZ),
            (sx * 0.098, -0.088, 1.500 + DZ),
            (sx * 0.086, -0.104, 1.405),
            (sx * 0.078, -0.108, 1.318),
        ]
        dirs_cheek = [(sx * 0.78, -0.60, 0.10), (sx * 0.88, -0.45, 0.0), (sx * 0.82, -0.56, 0.0), (sx * 0.65, -0.75, -0.04), (sx * 0.45, -0.88, -0.05), (sx * 0.35, -0.92, -0.08)]
        _add_hair_ribbon_sheet(bm_bangs, pts_cheek, [0.022, 0.024, 0.021, 0.016, 0.012, 0.004], dirs_cheek, thickness=0.008, n_col=4, mat_idx=0)

        pts_ear = [
            (sx * 0.084, -0.016, 1.732 + DZ),
            (sx * 0.108, -0.022, 1.648 + DZ),
            (sx * 0.108, -0.032, 1.552 + DZ),
            (sx * 0.096, -0.045, 1.455),
        ]
        add_tube_along_path(
            bm_bangs, pts_ear, [0.021, 0.023, 0.018, 0.004],
            sides=6, flat_y=0.45, mat_idx=0, diamond=True,
        )

    hair_bangs = create_mesh_obj("Hair_Bangs_SideLocks", bm_bangs, col, mat=mats["hair"])
    add_subsurf(hair_bangs, levels=1, render_levels=1)

    # --- 4.3 Hair_Topknot ---
    bm_knot = bmesh.new()
    add_ellipsoid_to_bm(
        bm_knot, (0.0, 0.052, 1.842 + DZ), (0.046, 0.050, 0.048),
        u_seg=18, v_seg=12, rot_euler=(math.radians(-22), 0.0, 0.0), mat_idx=0,
    )
    add_torus_to_bm(
        bm_knot, (0.0, 0.042, 1.805 + DZ), 0.042, 0.016,
        u_seg=18, v_seg=10, rot_euler=(math.radians(-20), 0.0, 0.0), mat_idx=0,
    )
    hair_topknot = create_mesh_obj("Hair_Topknot", bm_knot, col, mat=mats["hair"])

    # --- 4.4 Hair_Back_Strands ---
    bm_back = bmesh.new()
    n_bh = 10
    n_bc = 15
    mane_rows = []
    for ih in range(n_bh):
        t = ih / (n_bh - 1)
        row = []
        for ic in range(n_bc):
            u = (ic / (n_bc - 1)) * 2.0 - 1.0
            tip_wave = 0.055 * math.cos(u * math.pi * 3.0) - 0.065 * (u ** 2)
            z_end = 1.095 + tip_wave
            z = (1.745 + DZ) * (1.0 - t) + z_end * t
            half_w = 0.088 + 0.072 * (t ** 0.78)
            x = u * half_w + 0.012 * math.sin(t * math.pi * 1.4) * (1.0 - 0.4 * abs(u))
            arch_y = (1.0 - u * u) * 0.032
            y = 0.072 + arch_y + 0.020 * math.sin(t * math.pi * 0.78) + 0.004 * math.sin(u * math.pi * 4.0) * t
            row.append(Vector((x, y, z)))
        mane_rows.append(row)
    add_thick_sheet_to_bm(bm_back, mane_rows, thickness=0.009, mat_idx=0)

    over_strands = [
        (-0.082, -0.124, 1.24, 0.019, -0.014, 0.136),
        (-0.046, -0.064, 1.15, 0.020, -0.008, 0.144),
        (-0.014, -0.016, 1.11, 0.019,  0.000, 0.138),
        ( 0.014,  0.018, 1.13, 0.019,  0.005, 0.144),
        ( 0.046,  0.068, 1.18, 0.020,  0.010, 0.138),
        ( 0.082,  0.124, 1.26, 0.019,  0.014, 0.142),
    ]
    for xs, xe, ze, hw, sway, y_peak in over_strands:
        pts = [
            (xs * 0.72, y_peak - 0.032, 1.725 + DZ),
            (xs,        y_peak - 0.010, 1.600 + DZ),
            ((xs + xe) * 0.5 + sway, y_peak, 1.440),
            (xe,        y_peak - 0.002, (1.440 + ze) * 0.5),
            (xe * 1.05, y_peak - 0.008, ze),
        ]
        dirs = [(xs * 2.0, 1.0, 0.15)] * 5
        _add_hair_ribbon_sheet(bm_back, pts, [hw * 0.85, hw, hw * 0.92, hw * 0.65, 0.004], dirs, thickness=0.006, n_col=4, mat_idx=0)

    hair_back = create_mesh_obj("Hair_Back_Strands", bm_back, col, mat=mats["hair"])

    # --- 4.5 Headpiece_JadeCrown ---
    bm_crown = bmesh.new()
    rows = []
    n_arc = 15
    n_h = 5
    crown_center = Vector((0.0, 0.036, 1.798 + DZ))
    tilt_x = math.radians(-16)
    rot_crown = Euler((tilt_x, 0.0, 0.0), "XYZ").to_matrix()
    for ih in range(n_h):
        t = ih / (n_h - 1)
        row = []
        for ia in range(n_arc):
            u = ia / (n_arc - 1)
            ang = math.radians(-108 + 216 * u)
            crest = math.cos((u - 0.5) * math.pi) ** 1.35
            h = 0.022 + 0.032 * crest
            z_loc = t * h
            r = 0.054 + 0.004 * t + 0.003 * crest
            local = Vector((math.sin(ang) * r, -math.cos(ang) * r, z_loc))
            row.append(crown_center + rot_crown @ local)
        rows.append(row)
    add_thick_sheet_to_bm(bm_crown, rows, thickness=0.0055, mat_idx=0, inner_mat_idx=0, rim_mat_idx=1)

    top_rim = []
    bot_rim = []
    for ia in range(n_arc):
        p_t = rows[-1][ia]
        p_b = rows[0][ia]
        out_t = Vector((p_t.x, p_t.y - crown_center.y, 0.0)).normalized()
        out_b = Vector((p_b.x, p_b.y - crown_center.y, 0.0)).normalized()
        top_rim.append(p_t + out_t * 0.0034 + Vector((0, 0,  0.0038)))
        bot_rim.append(p_b + out_b * 0.0038 + Vector((0, 0, -0.0038)))
    add_tube_along_path(bm_crown, top_rim, [0.0034] * n_arc, sides=6, mat_idx=1)
    add_tube_along_path(bm_crown, bot_rim, [0.0034] * n_arc, sides=6, mat_idx=1)

    gem_pos = crown_center + rot_crown @ Vector((0.0, -0.059, 0.028))
    add_ellipsoid_to_bm(bm_crown, gem_pos, (0.012, 0.007, 0.017), u_seg=12, v_seg=8, rot_euler=(tilt_x, 0.0, 0.0), mat_idx=1)
    gem_core = crown_center + rot_crown @ Vector((0.0, -0.063, 0.028))
    add_ellipsoid_to_bm(bm_crown, gem_core, (0.0088, 0.006, 0.013), u_seg=12, v_seg=8, rot_euler=(tilt_x, 0.0, 0.0), mat_idx=2)

    headpiece_crown = create_mesh_obj("Headpiece_JadeCrown", bm_crown, col, mat=mats["jade_crown"])
    headpiece_crown.data.materials.append(mats["gold_bright"])
    headpiece_crown.data.materials.append(mats["jade"])

    # --- 4.6 Headpiece_Hairpin ---
    bm_pin = bmesh.new()
    pin_pts = [
        (-0.118, 0.050, 1.816 + DZ),
        (-0.060, 0.050, 1.819 + DZ),
        ( 0.000, 0.050, 1.821 + DZ),
        ( 0.060, 0.050, 1.819 + DZ),
        ( 0.118, 0.050, 1.816 + DZ),
    ]
    add_tube_along_path(bm_pin, pin_pts, [0.0022, 0.0032, 0.0036, 0.0032, 0.0022], sides=8, mat_idx=0)
    for sx in (-1.0, 1.0):
        add_ellipsoid_to_bm(bm_pin, (sx * 0.116, 0.050, 1.816 + DZ), (0.0076, 0.0066, 0.0066), u_seg=10, v_seg=8, mat_idx=0)
        add_ellipsoid_to_bm(bm_pin, (sx * 0.104, 0.050, 1.817 + DZ), (0.0044, 0.0052, 0.0052), u_seg=8, v_seg=6, mat_idx=0)
    headpiece_pin = create_mesh_obj("Headpiece_Hairpin", bm_pin, col, mat=mats["gold_bright"])

    # --- 4.7 Hair_Ribbons_Cyan ---
    bm_rib = bmesh.new()
    add_ellipsoid_to_bm(bm_rib, (0.0, 0.095, 1.785 + DZ), (0.024, 0.014, 0.013), u_seg=10, v_seg=8, mat_idx=0)

    for sx, x_reach, z_end, wave in [(-1.0, 0.195, 1.24, 0.024), (1.0, 0.180, 1.20, -0.022)]:
        rows_r = []
        n_steps = 16
        for i in range(n_steps):
            t = i / (n_steps - 1)
            z = (1.785 + DZ) * (1.0 - t) + z_end * t
            w = 0.024 * (1.0 - 0.25 * t)
            cx = sx * (0.020 + x_reach * (t ** 0.78) + wave * math.sin(t * math.pi * 2.1))
            cy = 0.104 + 0.042 * math.sin(t * math.pi * 0.75) - 0.045 * (t ** 1.4)
            rows_r.append([Vector((cx - w * 0.5, cy, z)), Vector((cx + w * 0.5, cy, z))])
        add_thick_sheet_to_bm(bm_rib, rows_r, thickness=0.0038, mat_idx=0)

    hair_ribbons = create_mesh_obj("Hair_Ribbons_Cyan", bm_rib, col, mat=mats["ribbon_cyan"])

    return [hair_scalp, hair_bangs, hair_topknot, hair_back, headpiece_crown, headpiece_pin, hair_ribbons]


# =============================================================================
# 5. COLLECTION 03_Costume_Layers — Layered Hanfu, Sleeves, Bracers, Sash, Boots
# =============================================================================

def build_inner_hanfu(col, mats):
    """
    1) Hanfu_Inner_YCollar: Ivory inner tunic with authentic left-over-right (hữu nhậm) crossed Y-collar + gold trim.
    2) Hanfu_Inner_FrontApron: Flowing ivory front center lower panel with gold hem trim & curled cloud-scroll accent.
    """
    # --- 5.1 Hanfu_Inner_YCollar ---
    bm = bmesh.new()
    # Inner ivory torso tunic (wrapping chest cleanly with 6mm clearance over body core)
    tunic_profile = [
        (1.04, 0.124, 0.088, 0.004),
        (1.14, 0.122, 0.086, 0.004),
        (1.26, 0.144, 0.095, 0.003),
        (1.37, 0.174, 0.101, 0.003),
        (1.43, 0.186, 0.094, 0.005),
    ]
    rings = []
    u_seg = 18
    for z, rx, ry, y_off in tunic_profile:
        ring = []
        for i in range(u_seg):
            th = 2.0 * math.pi * i / u_seg
            cx, sy = math.cos(th), math.sin(th)
            # Carve clean V-neck dip at front chest so neck & collar overlap read crisply
            z_mod = z
            if z > 1.35 and sy < -0.35:
                v_dip = (-sy - 0.35) / 0.65
                z_mod -= 0.085 * v_dip * (1.0 - abs(cx) * 0.7)
            ring.append(Vector((cx * rx, sy * ry + y_off, z_mod)))
        rings.append(ring)
    add_loft_to_bm(bm, rings, mat_idx=0, cap_start=True, cap_end=True)

    # Authentic hữu nhậm crossed Y-collar (character facing -Y: +X = character LEFT / viewer right):
    # Character's LEFT lapel (+X shoulder, viewer's upper-right) crosses IN FRONT over RIGHT lapel (-X shoulder)!
    # Under-lapel (character's RIGHT shoulder -X down toward +X waist, recessed cleanly at y = -0.103)
    under_pts = [
        (-0.068,  0.025, 1.468),
        (-0.072, -0.048, 1.448),
        (-0.056, -0.094, 1.385),
        (-0.022, -0.103, 1.315),
        ( 0.025, -0.100, 1.235),
        ( 0.062, -0.094, 1.150),
    ]
    add_tube_along_path(bm, under_pts, [0.015, 0.017, 0.018, 0.018, 0.016, 0.014], sides=8, flat_y=0.45, mat_idx=0)
    # Gold border on under-lapel inner (+X) edge
    under_gold = [(p[0] + 0.009, p[1] - 0.0065, p[2] + 0.002) for p in under_pts[1:]]
    add_tube_along_path(bm, under_gold, [0.0044] * len(under_gold), sides=6, mat_idx=1)

    # Over-lapel (character's LEFT shoulder +X crossing diagonally IN FRONT at y = -0.116 down to -X waist)
    over_pts = [
        ( 0.068,  0.025, 1.468),
        ( 0.072, -0.052, 1.448),
        ( 0.056, -0.101, 1.385),
        ( 0.018, -0.116, 1.312),
        (-0.028, -0.112, 1.232),
        (-0.068, -0.101, 1.148),
    ]
    add_tube_along_path(bm, over_pts, [0.016, 0.018, 0.019, 0.019, 0.017, 0.015], sides=8, flat_y=0.45, mat_idx=0)
    # Gold border on over-lapel inner (-X) edge
    over_gold = [(p[0] - 0.0095, p[1] - 0.0075, p[2] + 0.002) for p in over_pts[1:]]
    add_tube_along_path(bm, over_gold, [0.0048] * len(over_gold), sides=6, mat_idx=1)

    # Back neck standing ivory collar band (slightly offset at junctions to avoid coplanar endcap tris)
    back_collar = [
        (-0.067, 0.029, 1.470),
        (-0.048, 0.064, 1.474),
        ( 0.000, 0.074, 1.476),
        ( 0.048, 0.064, 1.474),
        ( 0.067, 0.029, 1.470),
    ]
    add_tube_along_path(bm, back_collar, [0.0145] * 5, sides=8, flat_y=0.5, mat_idx=0)

    collar_obj = create_mesh_obj("Hanfu_Inner_YCollar", bm, col, mat=mats["hanfu_ivory"])
    collar_obj.data.materials.append(mats["gold_brocade"])

    # --- 5.2 Hanfu_Inner_FrontApron ---
    bm_ap = bmesh.new()
    rows = []
    n_h = 10
    n_w = 9
    for ih in range(n_h):
        t = ih / (n_h - 1)
        z = 1.110 * (1.0 - t) + 0.285 * t
        # Narrower graceful panel leaving dark trousers & tall boots clearly visible on both sides
        half_w = 0.068 + 0.050 * (t ** 1.10)
        y_base = -0.103 - 0.066 * (t ** 1.2)
        row = []
        for iw in range(n_w):
            u = (iw / (n_w - 1)) * 2.0 - 1.0  # -1..1
            x = u * half_w
            curve_y = 0.020 * (u ** 2) - 0.007 * math.cos(u * math.pi * 2.0) * t
            z_hem = z - 0.024 * (1.0 - u ** 2) * (t ** 1.8)
            row.append(Vector((x, y_base + curve_y, z_hem)))
        rows.append(row)
    add_thick_sheet_to_bm(bm_ap, rows, thickness=0.0065, mat_idx=0, inner_mat_idx=0, rim_mat_idx=1)

    # Slim silk gold-brocade hem border
    hem_pts = [rows[-1][iw] + Vector((0, -0.0035, 0.001)) for iw in range(n_w)]
    add_tube_along_path(bm_ap, hem_pts, [0.0034] * n_w, sides=6, mat_idx=1)

    # Flush silk cloud-scroll filigree above apron hem
    def apron_surface_pt(u, z_val):
        t_est = max(0.0, min(1.0, (1.110 - z_val) / (1.110 - 0.285)))
        hw = 0.068 + 0.050 * (t_est ** 1.10)
        yb = -0.103 - 0.066 * (t_est ** 1.2)
        cy = 0.020 * (u ** 2) - 0.007 * math.cos(u * math.pi * 2.0) * t_est
        return Vector((u * hw, yb + cy - 0.0042, z_val))

    for sx in (-1.0, 1.0):
        scroll_pts = []
        for k in range(11):
            s = k / 10.0
            if s < 0.60:
                p = s / 0.60
                u_val = sx * (0.76 - 0.64 * p)
                z_val = 0.320 + 0.044 * math.sin(p * math.pi * 0.9) + 0.018 * p
            else:
                p = (s - 0.60) / 0.40
                ang = p * math.pi * 1.65
                rad_u = 0.16 * (1.0 - 0.45 * p)
                rad_z = 0.022 * (1.0 - 0.45 * p)
                u_val = sx * (0.16 + rad_u * math.cos(ang + math.pi))
                z_val = 0.362 + rad_z * math.sin(ang)
            scroll_pts.append(apron_surface_pt(u_val, z_val))
        add_tube_along_path(bm_ap, scroll_pts, [0.0028] * len(scroll_pts), sides=5, mat_idx=1)

    apron_obj = create_mesh_obj("Hanfu_Inner_FrontApron", bm_ap, col, mat=mats["hanfu_ivory"])
    apron_obj.data.materials.append(mats["gold_brocade"])

    return collar_obj, apron_obj


def build_bracers_and_wide_sleeves(col, mats):
    """
    1) Bracers_Forearm_Dark: Snug dark slate-charcoal forearm guards fitted to relaxed arms.
    2) Sleeves_Wide_White: Graceful billowing off-white hanfu bell sleeves with sleek gold_brocade trim.
    """
    bm_br = bmesh.new()
    for sx in (-1.0, 1.0):
        p_top = Vector((sx * 0.300, 0.004, 1.132))
        p_mid = Vector((sx * 0.335, -0.006, 1.052))
        p_bot = Vector((sx * 0.365, -0.017, 0.974))
        add_tube_along_path(bm_br, [p_top, p_mid, p_bot], [0.041, 0.038, 0.032], sides=12, flat_y=0.92, mat_idx=0)
        add_tube_along_path(
            bm_br,
            [p_top.lerp(p_mid, 0.05), p_top.lerp(p_mid, 0.19)],
            [0.0435, 0.0428], sides=12, flat_y=0.92, mat_idx=1,
        )
        add_tube_along_path(
            bm_br,
            [p_mid.lerp(p_bot, 0.78), p_mid.lerp(p_bot, 0.94)],
            [0.0358, 0.0345], sides=12, flat_y=0.92, mat_idx=1,
        )
        strip_pts = [
            p_top + Vector((sx * 0.032, -0.028, 0.0)),
            p_mid + Vector((sx * 0.030, -0.026, 0.0)),
            p_bot + Vector((sx * 0.025, -0.022, 0.0)),
        ]
        add_tube_along_path(bm_br, strip_pts, [0.0034, 0.0036, 0.0032], sides=5, mat_idx=1)

    bracers_obj = create_mesh_obj("Bracers_Forearm_Dark", bm_br, col, mat=mats["bracer_dark"])
    bracers_obj.data.materials.append(mats["gold_brocade"])

    bm_sl = bmesh.new()
    for sx in (-1.0, 1.0):
        n_len = 10
        n_rad = 20
        outer_rings = []
        inner_rings = []
        arm_start = Vector((sx * 0.165, 0.008, 1.398))
        arm_end = Vector((sx * 0.340, -0.010, 1.028))
        axis = (arm_end - arm_start).normalized()
        up_ref = Vector((0, 0, 1))
        fwd = axis.cross(up_ref).normalized() * sx
        up_perp = fwd.cross(axis).normalized() * sx

        for il in range(n_len):
            t = il / (n_len - 1)
            sag = Vector((sx * 0.018 * math.sin(t * math.pi), 0.0, -0.028 * math.sin(t * math.pi)))
            c = arm_start.lerp(arm_end, t) + sag
            drape_up = up_perp.lerp(Vector((0.0, 0.0, 1.0)), 0.72 * (t ** 0.82)).normalized()

            r_top = 0.052 + 0.024 * t
            r_side = 0.054 + 0.044 * (t ** 1.15)
            drape_drop = 0.058 + 0.255 * (t ** 1.25) + 0.026 * math.sin(t * math.pi)
            wall = 0.007

            o_ring = []
            i_ring = []
            for ir in range(n_rad):
                th = 2.0 * math.pi * ir / n_rad
                cf = math.cos(th)
                su = math.sin(th)
                if su >= 0:
                    pt_out = c + fwd * (r_side * cf) + up_perp * (r_top * su)
                else:
                    fold = 1.0 + 0.05 * math.sin(th * 3.0) * t
                    rad_f = r_side * cf * (1.0 + 0.12 * (-su))
                    pt_out = c + fwd * rad_f + drape_up * (drape_drop * su * fold)
                in_dir = (c - pt_out)
                if in_dir.length > 1e-5:
                    in_dir.normalize()
                pt_in = pt_out + in_dir * wall
                o_ring.append(pt_out)
                i_ring.append(pt_in)
            outer_rings.append(o_ring)
            inner_rings.append(i_ring)

        v_out = [[bm_sl.verts.new(p) for p in ring] for ring in outer_rings]
        v_in = [[bm_sl.verts.new(p) for p in ring] for ring in inner_rings]
        for il in range(n_len - 1):
            for ir in range(n_rad):
                jn = (ir + 1) % n_rad
                mat_o = 2 if il == n_len - 2 else 0
                f_o = bm_sl.faces.new((v_out[il][ir], v_out[il][jn], v_out[il + 1][jn], v_out[il + 1][ir]))
                f_o.material_index = mat_o
                f_i = bm_sl.faces.new((v_in[il][ir], v_in[il + 1][ir], v_in[il + 1][jn], v_in[il][jn]))
                f_i.material_index = 1

        for ir in range(n_rad):
            jn = (ir + 1) % n_rad
            f_s = bm_sl.faces.new((v_out[0][ir], v_in[0][ir], v_in[0][jn], v_out[0][jn]))
            f_s.material_index = 0
            f_e = bm_sl.faces.new((v_out[-1][ir], v_out[-1][jn], v_in[-1][jn], v_in[-1][ir]))
            f_e.material_index = 2

        cuff_pts = outer_rings[-1]
        add_tube_along_path(bm_sl, cuff_pts, [0.0034] * len(cuff_pts), sides=6, mat_idx=2, closed_path=True)

    sleeves_obj = create_mesh_obj("Sleeves_Wide_White", bm_sl, col, mat=mats["sleeve_white"])
    sleeves_obj.data.materials.append(mats["sleeve_lining"])
    sleeves_obj.data.materials.append(mats["gold_brocade"])
    return bracers_obj, sleeves_obj


def build_outer_jade_robe(col, mats):
    """
    Robe_Outer_JadeTeal:
    Structured jade-teal sleeveless outer coat with wider front split revealing dark martial-arts
    trousers & tall cloud-tread boots alongside the ivory front apron + refined gold_brocade trim.
    """
    bm = bmesh.new()

    n_h = 7
    n_u = 22
    bodice_rows = []
    for ih in range(n_h):
        t = ih / (n_h - 1)
        z = 1.124 * (1.0 - t) + 1.448 * t
        rx = 0.132 + 0.068 * (t ** 0.85)
        ry_f = 0.102 + 0.016 * math.sin(t * math.pi)
        ry_b = 0.104 + 0.016 * math.sin(t * math.pi)
        row = []
        for iu in range(n_u):
            open_half_ang = math.radians(24 + 28 * t)
            u = iu / (n_u - 1)
            ang = (-math.pi * 0.5 + open_half_ang) + u * (2.0 * math.pi - 2.0 * open_half_ang)
            cx, sy = math.cos(ang), math.sin(ang)
            ry = ry_f if sy < 0 else ry_b
            x = cx * rx
            y = sy * ry + 0.004
            row.append(Vector((x, y, z)))
        bodice_rows.append(row)
    add_thick_sheet_to_bm(bm, bodice_rows, thickness=0.008, mat_idx=0, inner_mat_idx=0, rim_mat_idx=1)

    left_edge = [bodice_rows[ih][0] + Vector((0, -0.0038, 0)) for ih in range(n_h)]
    right_edge = [bodice_rows[ih][-1] + Vector((0, -0.0038, 0)) for ih in range(n_h)]
    add_tube_along_path(bm, left_edge, [0.0038] * n_h, sides=6, mat_idx=1)
    add_tube_along_path(bm, right_edge, [0.0038] * n_h, sides=6, mat_idx=1)

    for sx in (-1.0, 1.0):
        sh_rows = []
        for ir in range(5):
            tr = ir / 4.0
            row = []
            for ic in range(7):
                tc = (ic / 6.0) * 2.0 - 1.0
                x = sx * (0.142 + 0.086 * tr)
                y = tc * (0.086 - 0.018 * tr) + 0.006
                z = 1.450 - 0.048 * (tr ** 1.4) - 0.016 * (tc ** 2)
                row.append(Vector((x, y, z)))
            sh_rows.append(row)
        add_thick_sheet_to_bm(bm, sh_rows, thickness=0.008, mat_idx=0, inner_mat_idx=0, rim_mat_idx=1)
        outer_rim = [sh_rows[-1][ic] + Vector((sx * 0.0025, 0, 0.002)) for ic in range(7)]
        add_tube_along_path(bm, outer_rim, [0.0038] * 7, sides=6, mat_idx=1)
        scroll_pts = [
            sh_rows[2][ic] + Vector((sx * 0.003, 0, 0.0045 + 0.004 * math.sin(ic * 1.4)))
            for ic in range(1, 6)
        ]
        add_tube_along_path(bm, scroll_pts, [0.0030] * len(scroll_pts), sides=5, mat_idx=1)

    # Lower A-line coat split wide in front to showcase dark trousers & tall boots!
    skirt_rows = []
    n_sh = 12
    n_su = 25
    for ih in range(n_sh):
        t = ih / (n_sh - 1)
        z = 1.106 * (1.0 - t) + 0.220 * t
        rx = 0.145 + 0.255 * (t ** 1.15)
        ry_f = 0.112 + 0.115 * (t ** 1.15)
        ry_b = 0.118 + 0.155 * (t ** 1.15)
        split_ang = math.radians(24 + 26 * (t ** 0.85))
        row = []
        for iu in range(n_su):
            u = iu / (n_su - 1)
            ang = (-math.pi * 0.5 + split_ang) + u * (2.0 * math.pi - 2.0 * split_ang)
            cx, sy = math.cos(ang), math.sin(ang)
            ry = ry_f if sy < 0 else ry_b
            pleat = 1.0 + 0.042 * math.sin(u * math.pi * 8.0) * t
            x = cx * rx * pleat
            y = sy * ry * pleat + 0.008
            corner_boost = math.exp(-((min(u, 1.0 - u)) / 0.10) ** 2) * (t ** 2)
            z_mod = z - 0.030 * corner_boost
            row.append(Vector((x, y, z_mod)))
        skirt_rows.append(row)
    add_thick_sheet_to_bm(bm, skirt_rows, thickness=0.008, mat_idx=0, inner_mat_idx=0, rim_mat_idx=1)

    front_edge_l = [skirt_rows[ih][0] + Vector((0, -0.0038, 0.004 if ih == n_sh - 1 else 0)) for ih in range(n_sh)]
    front_edge_r = [skirt_rows[ih][-1] + Vector((0, -0.0038, 0.004 if ih == n_sh - 1 else 0)) for ih in range(n_sh)]
    bottom_hem = [skirt_rows[-1][iu] + Vector((0, 0, -0.0045)) for iu in range(n_su)]
    add_tube_along_path(bm, front_edge_l, [0.0038] * n_sh, sides=6, mat_idx=1)
    add_tube_along_path(bm, front_edge_r, [0.0038] * n_sh, sides=6, mat_idx=1)
    add_tube_along_path(bm, bottom_hem, [0.0040] * n_su, sides=6, mat_idx=1)

    # Flush silk brocade cloud-scroll embroidery sitting cleanly proud of lower skirt surface
    def skirt_surface_pt(u, t):
        z = 1.106 * (1.0 - t) + 0.220 * t
        rx = 0.145 + 0.255 * (t ** 1.15)
        ry_f = 0.112 + 0.115 * (t ** 1.15)
        ry_b = 0.118 + 0.155 * (t ** 1.15)
        split_ang = math.radians(24 + 26 * (t ** 0.85))
        ang = (-math.pi * 0.5 + split_ang) + u * (2.0 * math.pi - 2.0 * split_ang)
        cx, sy = math.cos(ang), math.sin(ang)
        ry = ry_f if sy < 0 else ry_b
        pleat = 1.0 + 0.042 * math.sin(u * math.pi * 8.0) * t
        x = cx * rx * pleat
        y = sy * ry * pleat + 0.008
        corner_boost = math.exp(-((min(u, 1.0 - u)) / 0.10) ** 2) * (t ** 2)
        z_mod = z - 0.030 * corner_boost
        out_n = Vector((x, y - 0.008, 0.0)).normalized()
        return Vector((x, y, z_mod)) + out_n * 0.0078

    for side_sign in (1.0, -1.0):
        pts_s1 = []
        for k in range(13):
            s = k / 12.0
            if s < 0.52:
                p = s / 0.52
                u_loc = 0.032 + 0.112 * p
                t_loc = 0.905 - 0.022 * math.sin(p * math.pi) - 0.030 * p
            else:
                p = (s - 0.52) / 0.48
                ang = p * math.pi * 1.22
                u_loc = 0.144 + 0.030 * (1.0 - 0.25 * p) * math.sin(ang)
                t_loc = 0.855 + 0.022 * (1.0 - 0.25 * p) * (1.0 - math.cos(ang))
            u_val = u_loc if side_sign > 0 else (1.0 - u_loc)
            pts_s1.append(skirt_surface_pt(u_val, t_loc))
        add_tube_along_path(bm, pts_s1, [0.0030] * len(pts_s1), sides=5, mat_idx=1)

        pts_s2 = []
        for k in range(11):
            s = k / 10.0
            ang = s * math.pi * 1.35
            u_loc = 0.070 + 0.032 * (1.0 - 0.40 * s) * math.cos(ang)
            t_loc = 0.775 - 0.034 * (1.0 - 0.40 * s) * math.sin(ang)
            u_val = u_loc if side_sign > 0 else (1.0 - u_loc)
            pts_s2.append(skirt_surface_pt(u_val, t_loc))
        add_tube_along_path(bm, pts_s2, [0.0028] * len(pts_s2), sides=5, mat_idx=1)

    robe_obj = create_mesh_obj("Robe_Outer_JadeTeal", bm, col, mat=mats["robe_teal"])
    robe_obj.data.materials.append(mats["gold_brocade"])
    return robe_obj


def build_waist_sash_and_pendant(col, mats):
    """
    1) Belt_WaistSash: Layered deep navy waist cummerbund with top & bottom gold trim.
    2) Belt_GoldBuckle_Cord: Prominent diamond antique gold center buckle + draped gold hip cord
       + left-hip dark-teal ribbon tails with gold tips.
    3) Accessory_JadePendant: Right-hip gold cord + carved circular emerald-jade Bi-disc + gold bead + silk tassel.
    """
    bm_sash = bmesh.new()
    sash_profile = [
        (1.060, 0.172, 0.136),
        (1.088, 0.168, 0.133),
        (1.115, 0.166, 0.131),
        (1.142, 0.168, 0.133),
        (1.170, 0.172, 0.136),
    ]
    rings = []
    u_seg = 24
    for z, rx, ry in sash_profile:
        rings.append([
            Vector((math.cos(2 * math.pi * i / u_seg) * rx, math.sin(2 * math.pi * i / u_seg) * ry + 0.004, z))
            for i in range(u_seg)
        ])
    add_loft_to_bm(bm_sash, rings, mat_idx=0, cap_start=True, cap_end=True)

    for z_ring, rx, ry, rad in [
        (1.170, 0.176, 0.140, 0.0045),
        (1.060, 0.176, 0.140, 0.0045),
        (1.115, 0.170, 0.135, 0.0034),
    ]:
        pts = [
            Vector((math.cos(2 * math.pi * i / u_seg) * rx, math.sin(2 * math.pi * i / u_seg) * ry + 0.004, z_ring))
            for i in range(u_seg)
        ]
        add_tube_along_path(bm_sash, pts, [rad] * len(pts), sides=6, mat_idx=1, closed_path=True)

    sash_obj = create_mesh_obj("Belt_WaistSash", bm_sash, col, mat=mats["sash_navy"])
    sash_obj.data.materials.append(mats["gold_brocade"])

    bm_bk = bmesh.new()
    bc = Vector((0.0, -0.136, 1.115))
    outer_d = [
        bc + Vector((0.0, -0.008, 0.052)),
        bc + Vector((0.044, 0.002, 0.0)),
        bc + Vector((0.0, -0.008, -0.052)),
        bc + Vector((-0.044, 0.002, 0.0)),
    ]
    inner_d = [
        bc + Vector((0.0, -0.015, 0.032)),
        bc + Vector((0.026, -0.008, 0.0)),
        bc + Vector((0.0, -0.015, -0.032)),
        bc + Vector((-0.026, -0.008, 0.0)),
    ]
    back_d = [p + Vector((0, 0.018, 0)) for p in outer_d]
    add_loft_to_bm(bm_bk, [back_d, outer_d, inner_d], mat_idx=0, cap_start=True, cap_end=True)

    cord_r = [
        (-0.020, -0.126, 1.095),
        (-0.075, -0.122, 1.045),
        (-0.132, -0.095, 1.022),
        (-0.165, -0.042, 1.048),
        (-0.162, 0.015, 1.082),
    ]
    add_tube_along_path(bm_bk, cord_r, [0.0044] * len(cord_r), sides=6, mat_idx=0)
    cord_l = [
        (0.020, -0.126, 1.095),
        (0.082, -0.120, 1.042),
        (0.140, -0.088, 1.032),
        (0.164, -0.030, 1.068),
    ]
    add_tube_along_path(bm_bk, cord_l, [0.0042] * len(cord_l), sides=6, mat_idx=0)

    for idx, (x_off, y_off, z_end) in enumerate([(0.156, -0.045, 0.64), (0.172, -0.010, 0.72)]):
        rows_t = []
        for ih in range(8):
            t = ih / 7.0
            z = 1.080 * (1.0 - t) + z_end * t
            x = x_off + 0.085 * (t ** 1.2)
            y = y_off - 0.015 * t
            w = 0.016 * (1.0 - 0.15 * t)
            rows_t.append([Vector((x, y - w * 0.5, z)), Vector((x + 0.003, y, z)), Vector((x, y + w * 0.5, z))])
        add_thick_sheet_to_bm(bm_bk, rows_t, thickness=0.004, mat_idx=1)
        add_ellipsoid_to_bm(bm_bk, (x_off + 0.085, y_off - 0.015, z_end - 0.006), (0.008, 0.010, 0.014), u_seg=8, v_seg=6, mat_idx=0)

    buckle_obj = create_mesh_obj("Belt_GoldBuckle_Cord", bm_bk, col, mat=mats["gold_bright"])
    buckle_obj.data.materials.append(mats["sash_navy"])

    bm_pd = bmesh.new()
    susp_pts = [
        (-0.142, -0.075, 1.088),
        (-0.168, -0.088, 1.015),
        (-0.184, -0.095, 0.945),
    ]
    add_tube_along_path(bm_pd, susp_pts, [0.0040, 0.0038, 0.0038], sides=6, mat_idx=0)
    add_ellipsoid_to_bm(bm_pd, (-0.184, -0.095, 0.942), (0.009, 0.009, 0.009), u_seg=8, v_seg=6, mat_idx=0)
    add_torus_to_bm(
        bm_pd, (-0.188, -0.098, 0.900), major_r=0.030, minor_r=0.012,
        u_seg=18, v_seg=10, rot_euler=(math.pi * 0.5, 0.0, 0.35), mat_idx=1, flat_z=0.58,
    )
    add_ellipsoid_to_bm(bm_pd, (-0.190, -0.100, 0.855), (0.010, 0.010, 0.012), u_seg=8, v_seg=6, mat_idx=0)
    tassel_profile = [
        (0.850, 0.009),
        (0.820, 0.016),
        (0.765, 0.024),
        (0.705, 0.028),
        (0.665, 0.020),
    ]
    t_rings = []
    for z, r in tassel_profile:
        t_rings.append([
            Vector((-0.190 - 0.022 * ((0.85 - z) / 0.19) + math.cos(2 * math.pi * i / 12) * r,
                    -0.100 + math.sin(2 * math.pi * i / 12) * r, z))
            for i in range(12)
        ])
    add_loft_to_bm(bm_pd, t_rings, mat_idx=2, cap_start=True, cap_end=True)

    pendant_obj = create_mesh_obj("Accessory_JadePendant", bm_pd, col, mat=mats["gold_bright"])
    pendant_obj.data.materials.append(mats["jade"])
    pendant_obj.data.materials.append(mats["tassel_teal"])

    return sash_obj, buckle_obj, pendant_obj


def build_trousers_and_boots(col, mats):
    """
    1) Trousers_Inner_Dark: Pleated dark slate-navy trousers visibly framed by the wider robe split.
    2) Boots_CloudTread: Tall mid-calf dark charcoal boots (V-cuff up to Z=0.43 m) with antique-gold trim & sole at Z=0.000.
    """
    bm_tr = bmesh.new()
    pelvis_rings = []
    for z, rx, ry in [(0.92, 0.145, 0.105), (0.99, 0.142, 0.102), (1.07, 0.132, 0.095)]:
        pelvis_rings.append([
            Vector((math.cos(2 * math.pi * i / 16) * rx, math.sin(2 * math.pi * i / 16) * ry + 0.005, z))
            for i in range(16)
        ])
    add_loft_to_bm(bm_tr, pelvis_rings, mat_idx=0, cap_start=True, cap_end=True)

    for sx in (-1.0, 1.0):
        leg_profile = [
            (0.96, sx * 0.090,  0.005, 0.086, 0.088),
            (0.80, sx * 0.102,  0.000, 0.090, 0.092),
            (0.64, sx * 0.110, -0.004, 0.088, 0.088),
            (0.51, sx * 0.115, -0.002, 0.078, 0.078),
            (0.41, sx * 0.118,  0.003, 0.052, 0.055),
            (0.34, sx * 0.118,  0.006, 0.044, 0.047),
        ]
        l_rings = []
        for z, cx, cy, rx, ry in leg_profile:
            ring = []
            for i in range(18):
                th = 2.0 * math.pi * i / 18
                fold = 1.0 + 0.055 * math.sin(th * 4.0) * (1.0 if 0.45 < z < 0.85 else 0.3)
                ring.append(Vector((cx + math.cos(th) * rx * fold, cy + math.sin(th) * ry * fold, z)))
            l_rings.append(ring)
        add_loft_to_bm(bm_tr, l_rings, mat_idx=0, cap_start=True, cap_end=True)

    trousers_obj = create_mesh_obj("Trousers_Inner_Dark", bm_tr, col, mat=mats["trousers_dark"])

    bm_bt = bmesh.new()
    for sx in (-1.0, 1.0):
        bx = sx * 0.118
        toe_yaw = sx * 0.12
        rot = Euler((0.0, 0.0, toe_yaw), "XYZ").to_matrix()

        sole_rings = []
        for z, scale in [(0.000, 1.0), (0.011, 1.02), (0.022, 0.99)]:
            ring = []
            for i in range(16):
                th = 2.0 * math.pi * i / 16
                cx, sy = math.cos(th), math.sin(th)
                rx = 0.044 * (0.86 if sy < -0.2 else 0.94) * scale
                ry = (0.142 if sy < 0 else 0.068) * scale
                local = Vector((cx * rx, sy * ry, z))
                ring.append(Vector((bx, 0.0, 0.0)) + rot @ local)
            sole_rings.append(ring)
        add_loft_to_bm(bm_bt, sole_rings, mat_idx=1, cap_start=True, cap_end=True)

        upper_specs = [
            (0.020, 0.043, 0.138, 0.066, 0.0),
            (0.052, 0.044, 0.126, 0.064, 0.0),
            (0.088, 0.043, 0.088, 0.060, 0.0),
            (0.135, 0.044, 0.056, 0.056, 0.0),
            (0.240, 0.052, 0.058, 0.060, 0.0),
            (0.350, 0.060, 0.064, 0.066, 0.0),
            (0.430, 0.065, 0.069, 0.070, 0.032),  # Taller mid-calf V-notch front crest!
        ]
        u_rings = []
        for z, rx, ry_f, ry_b, v_crest in upper_specs:
            ring = []
            for i in range(16):
                th = 2.0 * math.pi * i / 16
                cx, sy = math.cos(th), math.sin(th)
                ry = ry_f if sy < 0 else ry_b
                z_mod = z + v_crest * (max(0.0, -sy) ** 1.6 - 0.35 * max(0.0, sy))
                local = Vector((cx * rx, sy * ry, z_mod))
                ring.append(Vector((bx, 0.0, 0.0)) + rot @ local)
            u_rings.append(ring)
        add_loft_to_bm(bm_bt, u_rings, mat_idx=0, cap_start=True, cap_end=True)

        cuff_pts = u_rings[-1]
        add_tube_along_path(bm_bt, cuff_pts, [0.0044] * len(cuff_pts), sides=5, mat_idx=2, closed_path=True)

        shin_pts = [
            Vector((bx, 0.0, 0.0)) + rot @ Vector((0.0, -0.071, 0.452)),
            Vector((bx, 0.0, 0.0)) + rot @ Vector((0.0, -0.065, 0.320)),
            Vector((bx, 0.0, 0.0)) + rot @ Vector((0.0, -0.059, 0.185)),
            Vector((bx, 0.0, 0.0)) + rot @ Vector((0.0, -0.092, 0.090)),
            Vector((bx, 0.0, 0.0)) + rot @ Vector((0.0, -0.141, 0.044)),
        ]
        add_tube_along_path(bm_bt, shin_pts, [0.0038, 0.0036, 0.0035, 0.0035, 0.0033], sides=5, mat_idx=2)

        # Raised exterior toe-cap gold arch (anchored into shin trim / toe surface, never buried enclosed!)
        toe_arch = [
            Vector((bx, 0.0, 0.0)) + rot @ Vector((-0.036, -0.106, 0.039)),
            Vector((bx, 0.0, 0.0)) + rot @ Vector((-0.022, -0.136, 0.040)),
            Vector((bx, 0.0, 0.0)) + rot @ Vector(( 0.000, -0.142, 0.044)),
            Vector((bx, 0.0, 0.0)) + rot @ Vector(( 0.022, -0.136, 0.040)),
            Vector((bx, 0.0, 0.0)) + rot @ Vector(( 0.036, -0.106, 0.039)),
        ]
        add_tube_along_path(bm_bt, toe_arch, [0.0036] * 5, sides=5, mat_idx=2)

    boots_obj = create_mesh_obj("Boots_CloudTread", bm_bt, col, mat=mats["boot_upper"])
    boots_obj.data.materials.append(mats["boot_sole"])
    boots_obj.data.materials.append(mats["gold_bright"])
    return trousers_obj, boots_obj


# =============================================================================
# 6. COLLECTION 04_Props_Weapons — Diagonal Back Scabbard & Glowing Flying Sword
# =============================================================================

def build_back_scabbard(col, mats):
    """
    Prop_BackScabbard:
    Diagonal dark-navy lacquered scabbard across back (~42° angle):
      - Mouth/hilt over character's RIGHT shoulder (-X, Z ≈ 1.48)
      - Tip/chape down at character's LEFT hip (+X, Z ≈ 0.78)
    Includes antique gold locket, mid-body suspension collar, pointed chape,
    and diagonal baldric strap hugging torso cleanly (connected to back robe, zero floating).
    """
    bm = bmesh.new()

    p_mouth = Vector((-0.245, 0.184, 1.495))
    p_tip = Vector((0.265, 0.194, 0.775))
    axis = (p_tip - p_mouth).normalized()
    back_n = Vector((0.0, 1.0, 0.0))
    width_dir = axis.cross(back_n).normalized()
    thick_dir = width_dir.cross(axis).normalized()

    n_seg = 10
    body_rings = []
    for i in range(n_seg):
        t = i / (n_seg - 1)
        c = p_mouth.lerp(p_tip, t)
        w = 0.028 * (1.0 - 0.30 * t)
        thk = 0.012 * (1.0 - 0.25 * t)
        ring = []
        for s in range(12):
            ang = 2.0 * math.pi * s / 12
            ring.append(c + width_dir * (math.cos(ang) * w) + thick_dir * (math.sin(ang) * thk))
        body_rings.append(ring)
    add_loft_to_bm(bm, body_rings, mat_idx=0, cap_start=True, cap_end=True)

    for t0, t1, w_scale, is_chape in [
        (-0.01, 0.085, 1.15, False),
        (0.45, 0.52, 1.14, False),
        (0.88, 1.03, 1.16, True),
    ]:
        f_rings = []
        for k in range(4):
            tk = t0 + (t1 - t0) * (k / 3.0)
            c = p_mouth.lerp(p_tip, tk)
            taper = (1.0 - 0.65 * (k / 3.0)) if is_chape else 1.0
            w = 0.028 * (1.0 - 0.28 * max(0.0, min(1.0, tk))) * w_scale * taper
            thk = 0.012 * (1.0 - 0.22 * max(0.0, min(1.0, tk))) * w_scale * taper
            ring = [
                c + width_dir * (math.cos(2 * math.pi * s / 12) * w) + thick_dir * (math.sin(2 * math.pi * s / 12) * thk)
                for s in range(12)
            ]
            f_rings.append(ring)
        add_loft_to_bm(bm, f_rings, mat_idx=1, cap_start=True, cap_end=True)

    strap_pts = [
        Vector((-0.155, 0.022, 1.448)),
        Vector((-0.172, 0.102, 1.462)),
        Vector((-0.165, 0.172, 1.410)),
        Vector((-0.075, 0.175, 1.310)),
        Vector(( 0.040, 0.176, 1.190)),
        Vector(( 0.145, 0.166, 1.090)),
        Vector(( 0.168, 0.105, 1.080)),
    ]
    add_tube_along_path(bm, strap_pts, [0.014, 0.016, 0.016, 0.016, 0.016, 0.015, 0.014], sides=6, flat_y=0.36, mat_idx=2)
    for t_loop, p_anchor in [
        (0.07, Vector((-0.165, 0.172, 1.410))),
        (0.49, Vector(( 0.040, 0.176, 1.190))),
    ]:
        p_scab = p_mouth.lerp(p_tip, t_loop)
        add_tube_along_path(bm, [p_anchor, p_scab], [0.008, 0.008], sides=6, mat_idx=1)

    hilt_start = p_mouth - axis * 0.01
    hilt_end = p_mouth - axis * 0.115
    add_tube_along_path(bm, [hilt_start, hilt_end], [0.013, 0.011], sides=8, flat_y=0.7, mat_idx=2)
    add_ellipsoid_to_bm(bm, hilt_end - axis * 0.012, (0.016, 0.014, 0.016), u_seg=8, v_seg=6, mat_idx=1)

    scab_obj = create_mesh_obj("Prop_BackScabbard", bm, col, mat=mats["scabbard_dark"])
    scab_obj.data.materials.append(mats["gold_bright"])
    scab_obj.data.materials.append(mats["baldric"])
    return scab_obj


def build_flying_sword(col, mats):
    """
    Prop_FlyingSword_Main (~1.05 m glowing cyan-gold Chinese jian):
    Built cleanly in local coordinates (Z = sword axis, hilt at bottom, blade tip at top)
    and placed heroically at character's right side with clear separation from Sleeves_Wide_White,
    featuring a solid sculpted beveled winged/cloud-feather crossguard flanking the emerald cabochon.
    """
    bm = bmesh.new()

    sword_origin = Vector((-0.58, -0.22, 0.84))
    sword_rot = Euler((math.radians(14), math.radians(-152), math.radians(10)), "XYZ").to_matrix()

    def xform(v):
        return sword_origin + sword_rot @ Vector(v)

    # 1. Double-edged diamond-section glowing blade (local Z = 0.00 to +0.80 m)
    blade_specs = [
        (0.000, 0.030, 0.0095),
        (0.180, 0.028, 0.0090),
        (0.420, 0.025, 0.0080),
        (0.640, 0.022, 0.0070),
        (0.745, 0.015, 0.0048),
        (0.815, 0.001, 0.001),
    ]
    b_rings = []
    for z, w, thk in blade_specs:
        pts = [
            xform((0.0, -thk, z)),          # front central ridge
            xform((w * 0.45, -thk * 0.55, z)),
            xform((w, 0.0, z)),             # right sharp edge
            xform((w * 0.45, thk * 0.55, z)),
            xform((0.0, thk, z)),           # back central ridge
            xform((-w * 0.45, thk * 0.55, z)),
            xform((-w, 0.0, z)),            # left sharp edge
            xform((-w * 0.45, -thk * 0.55, z)),
        ]
        b_rings.append(pts)

    v_b = [[bm.verts.new(p) for p in ring] for ring in b_rings]
    for r in range(len(v_b) - 1):
        for i in range(8):
            j = (i + 1) % 8
            m_idx = 0 if i in (0, 3, 4, 7) else 1
            f = bm.faces.new((v_b[r][i], v_b[r][j], v_b[r + 1][j], v_b[r + 1][i]))
            f.material_index = m_idx
    # Cap blade base & tip
    vc_b = bm.verts.new(xform((0, 0, 0.0)))
    vc_t = bm.verts.new(xform((0, 0, 0.822)))
    for i in range(8):
        j = (i + 1) % 8
        f0 = bm.faces.new((vc_b, v_b[0][j], v_b[0][i]))
        f0.material_index = 1
        f1 = bm.faces.new((vc_t, v_b[-1][i], v_b[-1][j]))
        f1.material_index = 0

    # 2. Sculpted bold winged antique gold crossguard (Hộ thủ, local Z ≈ -0.028 to +0.042)
    g_rings = [
        [xform((math.cos(2 * math.pi * i / 12) * 0.034, math.sin(2 * math.pi * i / 12) * 0.018, -0.028)) for i in range(12)],
        [xform((math.cos(2 * math.pi * i / 12) * 0.048, math.sin(2 * math.pi * i / 12) * 0.022,  0.002)) for i in range(12)],
        [xform((math.cos(2 * math.pi * i / 12) * 0.040, math.sin(2 * math.pi * i / 12) * 0.017,  0.038)) for i in range(12)],
    ]
    add_loft_to_bm(bm, g_rings, mat_idx=2, cap_start=True, cap_end=True)

    # Solid, sculpted beveled winged / cloud-feather plates flanking center emerald cabochon
    for sx in (-1.0, 1.0):
        wing_rows = []
        n_v = 4
        n_u = 7
        for iv in range(n_v):
            v = iv / (n_v - 1)  # 0 = lower scalloped feather edge, 1 = arched upper wing crest
            row = []
            for iu in range(n_u):
                u = iu / (n_u - 1)  # 0 = embedded root in guard hub, 1 = sweeping wingtip
                x_loc = sx * (0.030 + 0.104 * u)
                z_top = 0.022 + 0.042 * math.sin(u * math.pi * 0.68) - 0.008 * (u ** 2)
                z_bot = -0.022 + 0.044 * (u ** 1.35) + 0.007 * math.sin(u * math.pi * 3.0) * (1.0 - 0.4 * u)
                # Taper cleanly to a sharp feather tip at u = 1
                z_loc = z_bot * (1.0 - v) + z_top * v
                if iu == n_u - 1:
                    z_loc = (z_top + z_bot) * 0.5 + 0.006 * (v - 0.5)
                y_loc = 0.0
                row.append(xform((x_loc, y_loc, z_loc)))
            wing_rows.append(row)
        add_thick_sheet_to_bm(bm, wing_rows, thickness=0.011, mat_idx=2)

        # Raised sculpted beveled ridge along upper wing crest for crisp metallic specular catchlight
        crest_pts = [
            xform((sx * (0.030 + 0.102 * (k / 5.0)), 0.0,
                   0.024 + 0.042 * math.sin((k / 5.0) * math.pi * 0.68) - 0.008 * ((k / 5.0) ** 2)))
            for k in range(6)
        ]
        add_tube_along_path(bm, crest_pts, [0.009, 0.0085, 0.0075, 0.0065, 0.0050, 0.0030], sides=6, flat_y=0.65, mat_idx=2)

    # Center glowing emerald-jade cabochon on both faces of crossguard
    for sy in (-1.0, 1.0):
        c_gem = xform((0.0, sy * 0.021, 0.002))
        add_ellipsoid_to_bm(bm, c_gem, (0.014, 0.010, 0.018), u_seg=10, v_seg=8, mat_idx=3)

    # 3. Dark teal-navy wrapped hilt (local Z = -0.022 to -0.195)
    hilt_pts = [xform((0.0, 0.0, -0.020 - 0.175 * (i / 6.0))) for i in range(7)]
    hilt_rads = [0.016, 0.0145, 0.0138, 0.0142, 0.0138, 0.0145, 0.0155]
    add_tube_along_path(bm, hilt_pts, hilt_rads, sides=10, flat_y=0.78, mat_idx=4)

    # Subtle gold grip collars
    for z_ring in (-0.065, -0.110, -0.155):
        p0 = xform((0, 0, z_ring - 0.006))
        p1 = xform((0, 0, z_ring + 0.006))
        add_tube_along_path(bm, [p0, p1], [0.0162, 0.0162], sides=10, flat_y=0.78, mat_idx=2)

    # 4. Flared antique gold lotus/cloud pommel (local Z = -0.192 to -0.242)
    pom_rings = [
        [xform((math.cos(2 * math.pi * i / 10) * 0.016, math.sin(2 * math.pi * i / 10) * 0.013, -0.190)) for i in range(10)],
        [xform((math.cos(2 * math.pi * i / 10) * 0.026, math.sin(2 * math.pi * i / 10) * 0.021, -0.214)) for i in range(10)],
        [xform((math.cos(2 * math.pi * i / 10) * 0.018, math.sin(2 * math.pi * i / 10) * 0.015, -0.232)) for i in range(10)],
        [xform((math.cos(2 * math.pi * i / 10) * 0.006, math.sin(2 * math.pi * i / 10) * 0.006, -0.244)) for i in range(10)],
    ]
    add_loft_to_bm(bm, pom_rings, mat_idx=2, cap_start=True, cap_end=True)

    sword_obj = create_mesh_obj("Prop_FlyingSword_Main", bm, col, mat=mats["sword_core"])
    sword_obj.data.materials.append(mats["sword_edge"])
    sword_obj.data.materials.append(mats["gold_bright"])
    sword_obj.data.materials.append(mats["jade"])
    sword_obj.data.materials.append(mats["sword_hilt"])
    return sword_obj


# =============================================================================
# 7. STUDIO LIGHTING, CYCLES CPU & 7-ANGLE RENDER PIPELINE
# =============================================================================

def setup_studio_and_cycles(samples=36):
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.03
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.render.image_settings.file_format = "PNG"

    # Color management: Khronos PBR Neutral (fallback AgX) for faithful albedo
    try:
        scene.view_settings.view_transform = "Khronos PBR Neutral"
    except TypeError:
        try:
            scene.view_settings.view_transform = "AgX"
        except TypeError:
            pass
    scene.view_settings.exposure = 0.02

    # Dark-navy studio world backdrop (#0D1321)
    world = bpy.data.worlds.new("Studio_World")
    scene.world = world
    nt = world.node_tree
    bg = next((n for n in nt.nodes if n.type == "BACKGROUND"), None)
    if bg:
        bg.inputs["Color"].default_value = hex_rgba("#0D1321")
        bg.inputs["Strength"].default_value = 0.48

    col_studio = get_or_create_collection("99_Studio_Rig")

    # 3-Point Studio Lighting (Warm Key + Cool Cyan Rim + Soft Fill + Overhead Accent)
    def add_area_light(name, loc, target, energy, color_hex, size_x, size_y):
        ld = bpy.data.lights.new(name=name, type="AREA")
        ld.energy = energy
        ld.color = hex_rgba(color_hex)[:3]
        ld.shape = "RECTANGLE"
        ld.size = size_x
        ld.size_y = size_y
        lo = bpy.data.objects.new(name, ld)
        link_object(lo, col_studio)
        lo.location = Vector(loc)
        direction = Vector(target) - lo.location
        lo.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        return lo

    # Warm Key Light (front-right 3/4, balanced for sculpted drapery shadows)
    add_area_light("Light_Key_Warm", (-2.2, -2.6, 2.5), (0.0, 0.0, 1.05), 245.0, "#FFF0DC", 1.8, 2.2)
    # Soft Cool Fill Light (front-left)
    add_area_light("Light_Fill_Soft", (2.4, -2.1, 1.6), (0.0, 0.0, 1.0), 95.0, "#C2DFF0", 2.4, 2.4)
    # Crisp Cyan-Teal Rim Light (back-left)
    add_area_light("Light_Rim_Cyan", (1.6, 2.4, 2.1), (0.0, 0.0, 1.2), 205.0, "#8AECE0", 1.2, 2.4)
    # Secondary Back-Right Rim Light (illuminates back scabbard & hair ribbons cleanly)
    add_area_light("Light_Rim_BackRight", (-1.8, 2.5, 1.9), (0.0, 0.0, 1.15), 165.0, "#D8E8FF", 1.5, 2.2)
    # Gentle Front-Low Bounce (softens chin & boot shadows)
    add_area_light("Light_Bounce_Low", (0.0, -2.2, 0.35), (0.0, 0.0, 0.9), 45.0, "#E0EEF5", 2.0, 1.0)

    # Camera
    cam_data = bpy.data.cameras.new("Studio_Camera")
    cam_data.lens = 85.0
    cam_data.clip_start = 0.05
    cam_data.clip_end = 100.0
    cam_obj = bpy.data.objects.new("Studio_Camera", cam_data)
    link_object(cam_obj, col_studio)
    scene.camera = cam_obj
    return cam_obj


def render_verification_views(cam_obj, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    scene = bpy.context.scene

    views = [
        # (filename, cam_loc, target_loc, res_x, res_y, lens)
        ("render_01_front_full.png",         (-0.12, -5.05, 0.98), (-0.16, 0.00, 0.96), 768, 1024, 85.0),
        ("render_02_back_full.png",          ( 0.00,  4.85, 0.98), ( 0.00, 0.00, 0.96), 768, 1024, 85.0),
        ("render_03_left_profile.png",       ( 4.85,  0.00, 0.98), ( 0.00, 0.00, 0.96), 768, 1024, 85.0),
        ("render_04_right_profile.png",      (-4.85,  0.00, 0.98), ( 0.00, 0.00, 0.96), 768, 1024, 85.0),
        ("render_05_three_quarter_hero.png", (-2.40, -4.25, 1.05), (-0.18, 0.00, 0.95), 768, 1024, 85.0),
        ("render_06_portrait_closeup.png",   (-0.26, -1.60, 1.60), ( 0.00, 0.00, 1.59), 1024, 1024, 90.0),
        ("render_07_detail_waist_props.png", (-1.05, -2.00, 1.02), (-0.22, -0.02, 0.96), 1024, 1024, 85.0),
    ]

    rendered = []
    for fname, loc, tgt, rx, ry, lens in views:
        cam_obj.location = Vector(loc)
        cam_obj.data.lens = lens
        direction = Vector(tgt) - cam_obj.location
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.resolution_x = rx
        scene.render.resolution_y = ry
        scene.render.resolution_percentage = 100
        filepath = os.path.join(out_dir, fname)
        scene.render.filepath = filepath
        bpy.ops.render.render(write_still=True)
        rendered.append({"file": filepath, "res": [rx, ry], "size": os.path.getsize(filepath)})
    return rendered


# =============================================================================
# 8. MAIN BUILD ENTRYPOINT
# =============================================================================

def build_character(out_blend, render_dir=None, samples=36):
    clear_scene()
    mats = create_materials()

    col_body = get_or_create_collection("01_Body_Head")
    col_hair = get_or_create_collection("02_Hair_Headpiece")
    col_costume = get_or_create_collection("03_Costume_Layers")
    col_props = get_or_create_collection("04_Props_Weapons")

    # 1. Body & Head
    head = build_head_face(col_body, mats)
    eyes, brows = build_eyes_and_brows(col_body, mats)
    body = build_body_torso_hands(col_body, mats)

    # 2. Hair & Headpiece
    hair_objs = build_hair_and_headpiece(col_hair, mats)

    # 3. Costume Layers
    collar, apron = build_inner_hanfu(col_costume, mats)
    bracers, sleeves = build_bracers_and_wide_sleeves(col_costume, mats)
    robe = build_outer_jade_robe(col_costume, mats)
    sash, buckle, pendant = build_waist_sash_and_pendant(col_costume, mats)
    trousers, boots = build_trousers_and_boots(col_costume, mats)

    # 4. Props & Weapons
    scabbard = build_back_scabbard(col_props, mats)
    sword = build_flying_sword(col_props, mats)

    all_char_meshes = [
        head, eyes, brows, body,
        *hair_objs,
        collar, apron, bracers, sleeves, robe, sash, buckle, pendant, trousers, boots,
        scabbard,
    ]
    all_meshes = all_char_meshes + [sword]

    # Apply modifiers, clean topology, apply transforms, generate clean UVs
    for obj in all_meshes:
        apply_all_modifiers_and_uv(obj)

    # Verify exact grounding at Z = 0.000
    min_z = min((boots.matrix_world @ v.co).z for v in boots.data.vertices)
    if abs(min_z) > 1e-5:
        for obj in all_meshes:
            obj.location.z -= min_z
            with bpy.context.temp_override(
                object=obj, active_object=obj, selected_objects=[obj], selected_editable_objects=[obj]
            ):
                bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    # Setup studio lighting & Cycles CPU
    cam_obj = setup_studio_and_cycles(samples=samples)

    # Save .blend
    os.makedirs(os.path.dirname(os.path.abspath(out_blend)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(out_blend))

    # Stats
    total_tris = 0
    obj_stats = {}
    for obj in all_meshes:
        me = obj.data
        me.calc_loop_triangles()
        tris = len(me.loop_triangles)
        total_tris += tris
        obj_stats[obj.name] = {
            "verts": len(me.vertices),
            "tris": tris,
            "dims": [round(d, 4) for d in obj.dimensions],
        }

    # Optional multi-angle studio renders
    renders = []
    if render_dir:
        renders = render_verification_views(cam_obj, render_dir)

    result = {
        "ok": True,
        "blend": os.path.abspath(out_blend),
        "character_objects": [o.name for o in all_char_meshes],
        "sword_objects": [sword.name],
        "total_objects": len(all_meshes),
        "total_materials": len(bpy.data.materials),
        "total_tris": total_tris,
        "objects": obj_stats,
        "renders": renders,
    }
    print("@@JSON@@" + json.dumps(result))
    return result


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Build Thanh Van Kiem Tien 3D character in Blender 5.3")
    p.add_argument("--out", default="assets/models/thanh-van-kiem-tien/thanh_van_kiem_tien.blend")
    p.add_argument("--render", default=None, help="Directory to render 7 studio verification views")
    p.add_argument("--samples", type=int, default=36, help="Cycles CPU samples per view")
    return p.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    build_character(args.out, render_dir=args.render, samples=args.samples)
