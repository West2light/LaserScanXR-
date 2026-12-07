# Point-cloud Web Demo (React + Three.js)

Demo kỹ thuật: hiển thị point cloud quét bằng máy quét laser trên trình duyệt, ưu tiên smartphone.
Technical demo: a laser-scanned point cloud rendered in the browser with React + Three.js (mobile-first).

> Dữ liệu là bộ dữ liệu **công khai** CRASLAB, không phải dữ liệu đo của khách hàng nào.

## Tính năng

- **Đoạn cuộn 5 bước (toàn nhà, bản nhẹ 8,3 MB):**
  1. nét mặt bằng dạng bản vẽ (điểm tường / cửa / cửa sổ ở độ cao 0,35–2,1 m);
  2. 20 vị trí đặt máy quét (ước tính) sáng lần lượt, điểm màu thật lan ra từ từng vị trí; trần vẽ thưa để vẫn thấy bên trong; dòng số liệu của bộ dữ liệu công bố (21 lần quét, khoảng 5,8 億 điểm);
  3. trần nâng lên rồi mờ đi, nhìn toàn nhà kiểu nhà búp bê;
  4. camera vào hành lang H tới cửa R2, đường 搬入経路 nét đứt màu cam vẽ dần trên sàn (chỉ minh hoạ lối đi, không có số đo);
  5. mở viewer tự do.
  Mọi hiệu ứng là hàm của tiến độ cuộn, nên cuộn ngược cho đúng hình như lúc cuộn xuôi.
- **Viewer tự do:**
  - xoay / phóng / di chuyển bằng chuột hoặc cảm ứng;
  - lăn chuột / chụm hai ngón: phóng to về phía điểm đang nhìn; khi đã đủ gần thì tự chuyển sang đi bộ về phía con trỏ, nên có thể đi xuyên qua cửa R1 / R2 vào trong phòng (camera không va chạm với tường);
  - góc nhìn có sẵn;
  - nhóm nút 「室内」: 6 góc nhìn trong phòng R2 / R1 (từ cửa vào, góc gần, góc xa); bấm nhãn R1 / R2 trên cảnh cũng bay tới góc nhìn cửa vào của phòng đó; sau khi tới nơi, kéo chuột để nhìn quanh tại chỗ (như góc nhìn thứ nhất), lăn chuột / chụm hai ngón để đi tới hoặc lùi lại (giữ Shift để đi nhanh); chọn 全体 / 廊下 / 搬入経路 hoặc điểm cửa thì trở lại chế độ xoay quanh như cũ;
  - màu: 実写 (ảnh thật, có đổ sáng tối theo hướng bề mặt) / 分類 (tô màu theo nhãn của bộ dữ liệu, kèm bảng chú thích; bấm một mục để làm nổi lớp đó) / 高さ (theo độ cao); ẩn trần;
  - bấm (hoặc chạm) vào một vật: hiện tên lớp của vật đó (ví dụ 「ウォーターサーバー」), các lớp khác mờ đi;
  - 範囲: 3部屋 / 全館 (toàn bộ toà nhà);
  - 2 mức chất lượng.
- **Hiển thị:**
  - Eye-Dome Lighting (viền tối ở chỗ độ sâu thay đổi, như Potree / CloudCompare);
  - đổ sáng tối theo hướng bề mặt (pháp tuyến tính trước cho từng điểm), giúp tách các vật nằm sát nhau.
- **Tải dữ liệu:**
  - chỉ tải khi cuộn tới gần đoạn 3D hoặc bấm nút;
  - trên PC hiện bản nhẹ trước rồi tự thay bằng bản chi tiết.
- **Dự phòng:** ảnh tĩnh khi bật reduced-motion, không có WebGL2, mất context, tải lỗi hoặc FPS thấp.
- **Debug:** thêm `#debug` vào URL để xem FPS, số điểm, DPR.

## Dữ liệu

| File | Điểm | Dung lượng | Lưới |
| --- | ---: | ---: | --- |
| `data/pointcloud_sp_v4.glb` (điện thoại) | 895.153 | 6,8 MB | 3 cm (trần 6 cm) |
| `data/pointcloud_pc_v4.glb` (PC) | 3.227.091 | 23,0 MB | 1,5 cm (trần 3,5 cm) |
| `data/pointcloud_building_sp_v4.glb` (toàn nhà, điện thoại) | 1.057.712 | 8,3 MB | 4 cm (trần 9 cm) |
| `data/pointcloud_building_pc_v4.glb` (toàn nhà, PC) | 3.749.306 | 27,5 MB | 2 cm (trần 5 cm) |

Vị trí máy quét toàn nhà: `scripts/stations_full.py` (ứng viên từ lỗ trên sàn) và bản đồ mật độ điểm sàn trên dữ liệu gốc (`floor_density.py` trong thư mục xử lý; mỗi máy quét để lại một đĩa thưa điểm ngay dưới chân). 13 vị trí cũ + 7 vị trí mới chọn theo tâm các đĩa đó; ghi trong `src/scene.json` (`stations`). Thời điểm hiện của từng điểm tính lại bằng `scripts/dense_v4_reveal.py prep_full.npz src/scene.json prep_full_r.npz`.

Ảnh đại diện và ảnh dự phòng từng bước được chụp từ chính renderer: `python3 scripts/capture_stills.py` (cần server tĩnh như phần e2e). Kiểm tra đoạn cuộn: `python3 scripts/e2e_story_full.py desktop|mobile`.

Nút 「範囲」 trong viewer chuyển giữa 3 phòng (H + R1 + R2, lưới dày) và toàn nhà (mọi phòng của bộ dữ liệu, lưới thưa hơn để file vẫn dưới ~30 MB). Toàn nhà tạo bằng `BBOX=full VOX=0.012 python3 scripts/extract_dense.py ...` trên file LAZ đầy đủ có nhãn, rồi chạy bước 2–3 như dưới với V=0.04/VC=0.09 (điện thoại) và V=0.02/VC=0.05 (PC).

GLB dạng điểm (`mode: POINTS`), nén meshopt + KHR_mesh_quantization.
- `COLOR_0`: RGB + 1 byte ở kênh alpha (bit 7 = cờ trần; bit 0–6 = thời điểm hiện trong đoạn cuộn).
- `COLOR_1`: pháp tuyến mã hoá octahedral (2 byte) + mã lớp 0–33 của bộ dữ liệu + 255.

Mã lớp và tên (tiếng Nhật / tiếng Anh) nằm trong `src/viewer/classes.ts`.

**Nguồn:** CRASLAB annotated point cloud — INESC TEC / FEUP, doi:[10.5281/zenodo.7948116](https://doi.org/10.5281/zenodo.7948116). Vùng dùng trong demo: hành lang H + phòng R1, R2. Giấy phép trên trang Zenodo: CC BY 4.0.

### Tạo lại dữ liệu

File gốc (`CRASLAB_annotated.asc`, 26,7 GB, 584.701.977 điểm, có nhãn) không nằm trong repo.

```bash
pip install numpy pandas scipy "laspy[lazrs]"
# 0. ASCII -> LAZ, giữ nhãn (LAS 1.4, point format 7) và cắt vùng H + R1 + R2
python3 scripts/asc_to_laz.py CRASLAB_annotated.asc crop_labeled.laz --bbox 7.72 -4.18 -1.26 18.185 13.96 1.565
# 1. Giữ 1 điểm / ô 1 cm (chạy theo từng phần, rồi gộp)
python3 scripts/extract_dense.py part crop_labeled.laz 0 45000000 p0.npz   # lặp lại với start tăng dần
python3 scripts/extract_dense.py merge dense_labeled_1cm.npz p*.npz
# 2. Hệ tọa độ demo, cờ trần, thời điểm hiện, pháp tuyến (16 điểm lân cận) và làm mượt nhãn
python3 scripts/dense_v4_prep.py dense_labeled_1cm.npz prep4.npz
# 3. Tạo từng tier rồi nén
P=prep4.npz N=sp V=0.03 VC=0.06 python3 scripts/dense_v4_tiers.py && npx gltfpack -i sp_raw.glb -o data/pointcloud_sp_v4.glb -cc -kn -km
P=prep4.npz N=pc V=0.015 VC=0.035 python3 scripts/dense_v4_tiers.py && npx gltfpack -i pc_raw.glb -o data/pointcloud_pc_v4.glb -cc -kn -km
```

Lưu ý:
- `src/scene.json` chứa offset tọa độ, camera, marker cửa và vị trí đặt máy; dữ liệu mới phải dùng đúng offset này.
- Màu: `CRASLAB_full.laz` lưu 8-bit; một số bản chuyển đổi khác lưu 16-bit (×257). `extract_dense.py` tự nhận dạng.

## Chạy và build

```bash
npm ci
VITE_DATA_BASE=./data/ npm run dev        # dev, đọc GLB từ /data
```

**Bản host tĩnh (Vercel...):**

```bash
VITE_DATA_BASE=./data/ npx vite build --outDir vercel-dist --emptyOutDir
cp -r data vercel-dist/data && cp deploy/vercel.json vercel-dist/
cd vercel-dist && vercel deploy        # preview; thêm --prod cho production
```

`deploy/vercel.json` đặt header `noindex` và cache cho `/data` và `/assets`.

**CI/CD (GitHub Actions, `.github/workflows/deploy-vercel.yml`):**
- Pull request vào `main`: quét thông tin nhạy cảm (cả lịch sử git) → kiểm tra kiểu → build. Không deploy.
- Merge / push vào `main`: các bước trên, rồi deploy bản build lên Vercel production. Có thể chạy tay ở tab Actions.
- Cần đặt trong *Settings → Secrets and variables → Actions*:
  - Variables: `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` (lấy trong `.vercel/project.json` sau `vercel link`).
  - Secret `VERCEL_TOKEN` (tạo ở Vercel → Account Settings → Tokens), **hoặc** variable `VERCEL_AUTH=oidc` để đăng nhập bằng OIDC của GitHub, không cần lưu token (cần tạo Vercel CLI OIDC policy cho repo này).
  - Secret `SENSITIVE_CHECK_TERMS`: tên khách hàng / tên dự án cần chặn, cách nhau bằng dấu phẩy. Không ghi vào file trong repo.
- Quét thông tin nhạy cảm ở máy: `npm run check:sensitive` (danh sách tên riêng đặt trong `.claude/sensitive-check.local.json`, đã gitignore).

**Bản Claude Artifact:** build không có `VITE_DATA_BASE`. GLB được upload làm asset của artifact và đọc qua `/_blob/<id>` (xem `src/config.ts`).

## Cấu trúc

```
src/
  App.tsx              trang chính (hero, đoạn cuộn, ghi công)
  story/               đoạn cuộn: tiến độ cuộn, camera keyframe, uniform theo tiến độ
  viewer/engine.ts     Engine (viewer tự do) + StoryEngine (đoạn cuộn), đọc GLB
  viewer/edl.ts        Eye-Dome Lighting
  viewer/pointsMaterial.ts  shader điểm (kích thước theo khoảng cách, màu, ẩn trần, hiệu ứng quét)
  data/cache.ts        cache ArrayBuffer GLB dùng chung
  scene.json           offset, camera, marker, vị trí đặt máy, keyframe
scripts/               xử lý dữ liệu (Python) + e2e (Playwright)
tools/pts_to_glb.py    chuyển ASCII point cloud → GLB điểm (công cụ ban đầu)
data/                  2 file GLB dùng cho demo
deploy/vercel.json
```

## Giới hạn hiện tại

- Chỉ một phần nhỏ của bản quét (hành lang + 2 phòng).
- Nhãn lớp của dataset bị mất trong file chuyển đổi, nên trần được lọc theo độ cao.
- Vòng tròn trống trên sàn là vị trí đặt máy quét: máy không quét được vùng ngay bên dưới.
- FPS trên điện thoại thật chưa được đo.
