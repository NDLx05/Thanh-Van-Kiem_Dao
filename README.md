# Thanh Vân Kiếm Đạo

Game hành động **2D Top-Down Open-World Pixel Art** phong cách Tu Tiên – Kiếm Hiệp chạy thuần HTML5 Canvas + Vanilla JavaScript + Web Audio API (không cần build, không phụ thuộc thư viện ngoài).

## Chơi ngay

- **Trên máy tính (Offline):** Tải repository về và mở trực tiếp file `index.html` bằng Chrome hoặc Edge.
- **Trên điện thoại (Web / PWA Màn hình ngang):** Bật **GitHub Pages** trong `Settings → Pages → Source: Deploy from a branch → main / (root)` rồi mở link bằng Safari hoặc Chrome trên điện thoại (hỗ trợ **Thêm vào Màn hình chính** qua `manifest.json`).

## Tính năng nổi bật

- **Đồ họa Pixel Art hiện đại (`~1:3`):** Nhân vật, quái vật, boss và cảnh quan đồng bộ với selective colored outlines, hue-shifted shading, rim-light, Y-sorting đi phía sau mái nhà/cây cối và hiệu ứng 360° pixel-snapped.
- **Thế giới mở liền mạch `4800×3600` (5 Đại Vực):**
  - **Thanh Vân Trấn** (Trung tâm an toàn)
  - **Trúc Hải Mê Lâm** (Đông)
  - **Hàn Băng Tuyết Cốc** (Bắc)
  - **Địa Hỏa Liệt Cốc** (Tây — sông dung nham & cầu gãy buộc Ngự Kiếm bay qua)
  - **Ma Đàn Cổ Điện** (Nam — đấu trường Đại Boss **Hộ Pháp Ma Tướng**)
- **Khám phá & Lưu trữ:** Minimap trực tiếp, Bản Đồ Thế Giới (`M`), sương mù khám phá (Fog-of-War), 5 Trận Pháp Truyền Tống, 12 Rương Tu Vi, chu kỳ Ngày/Đêm, thời tiết từng vùng và tự động lưu `localStorage`.
- **Chiến đấu & Tu luyện:**
  - **Ngự Kiếm Phi Hành (`Space` / `Shift`):** Bay 360° vượt sông/nham thạch, cạn Linh Lực sẽ rơi vào trạng thái **Cạn Khí** và cần hồi 25% trên đất liền (hồi cực nhanh và nạp lại Đan dược tại **Tụ Linh Trận**).
  - **Chiến đấu 360°:** Combo 3 nhịp (`J` / Chuột trái) phóng kiếm khí ở nhịp 3, Lướt né i-frame (`K` / Chuột phải), **3 Hồi Nguyên Đan** (`Q`).
  - **Hóa Dạng Pháp Tướng (`R` ở 100% Nộ Khí):** Tăng 60% sát thương, 30% tốc độ, mọi đòn đánh phóng kiếm khí, giảm 50% tiêu hao Linh Lực trong 10 giây; hết giờ chuyển sang 3 giây **Hao Kiệt**.
  - **Bảng Tiềm Năng (`Tab`) & 5 Cảnh Giới:** Nâng **Cân Cốt**, **Linh Mạch**, **Kiếm Ý** bằng điểm Tu Vi để đột phá từ *Luyện Khí → Trúc Cơ → Kim Đan → Nguyên Anh → Hóa Thần*.

## Điều khiển

| Hành động | PC (Phím / Chuột) | Điện thoại (Màn hình ngang) |
|---|---|---|
| Di chuyển 360° | `W A S D` hoặc phím mũi tên | Joystick cảm ứng bên trái |
| Chém 3 nhịp + Kiếm Khí | `J` hoặc Chuột trái | Nút **Chém** (có Soft Auto-Aim) |
| Lướt Né (i-frame) | `K` hoặc Chuột phải | Nút **Né** |
| Bật / Tắt Ngự Kiếm | `Space` hoặc `Shift` | Nút **Kiếm** |
| Uống Hồi Nguyên Đan | `Q` | Nút **Đan** |
| Hóa Dạng Pháp Tướng | `R` | Nút **Hóa** |
| Mở Bảng Tiềm Năng | `Tab` | Nút `[Tab] Tiềm Năng` |
| Mở Bản Đồ Thế Giới | `M` | Chạm Minimap hoặc nút `[M] Bản Đồ` |
| Tương tác / Mở rương | `E` | Nút ngữ cảnh **Mở / Trận** |
| Bật / Tắt Âm thanh | `N` | Nút 🔊 / 🎵 |
