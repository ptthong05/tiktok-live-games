# TikTok Live Games

Bộ sưu tập các game và sân khấu tương tác dành cho livestream **TikTok LIVE** (chạy cùng TikTok LIVE Studio hoặc OBS). Người xem tương tác trực tiếp qua bình luận, thả tim và tặng quà ngay trên màn hình phát trực tiếp.

## Danh sách dự án

| Thư mục | Tên game | Mô tả ngắn | Hướng dẫn chi tiết |
| --- | --- | --- | --- |
| [`ban_do/`](./ban_do/) | **Việt Nam đất nước ta ơi** | Game bản đồ Việt Nam 34 tỉnh, thành (có Hoàng Sa, Trường Sa). Người xem comment tên tỉnh/thành quê mình để bay tới bản đồ, cộng điểm quê nhà và nghe MC giới thiệu món ngon, danh thắng. | [README](./ban_do/README.md) |
| [`chua_online_01/`](./chua_online_01/) | **Chánh Điện Tịnh Tâm** | Chánh điện online 2.5D cho TikTok LIVE. Người xem bình luận để vào ngồi bồ đoàn tụng kinh, gõ từ khóa đổi nhân vật, tặng quà để xướng tên hồi hướng kèm nhạc thiền, chuông, mõ. | [README](./chua_online_01/README.md) |
| [`chua_online_02/`](./chua_online_02/) | **Đi Chùa Online (3D)** | Sân khấu 3D tương tác: người xem gõ từ khóa (`adidaphat`) để nhân vật mang tên và avatar đi lên thắp hương, thả tim mưa hoa sen, gieo quẻ giải trí, bảng TOP Thành Tâm và giọng đọc tiếng Việt. | [README](./chua_online_02/README.md) |
| [`lop_hoc_chu/`](./lop_hoc_chu/) | **Lớp Học Chữ** | Game lớp học 2D tương tác cùng cô Ngân: đoán chữ xáo trộn, đuổi hình bắt chữ, toán nhẩm, đố mẹo, game lớn (Đường lên đỉnh Everest, Rung Chuông Đồng), bảng xếp hạng và học bạ. | [README](./lop_hoc_chu/README.md) |

## Yêu cầu chung

- **Hệ điều hành**: Windows 10/11 (các dự án `ban_do`, `chua_online_02`, `lop_hoc_chu` có sẵn file `BAT-LIVE.bat` chạy một chạm; `chua_online_01` chạy qua Node.js trong `chua_online_01/live/`).
- **Node.js**: bản LTS (khuyến nghị Node.js 20 trở lên).
- **Internet**: cần kết nối mạng để đọc sự kiện TikTok LIVE và tạo giọng đọc tiếng Việt (Edge TTS).
- **Phần mềm phát**: [TikTok LIVE Studio](https://www.tiktok.com/studio/download) hoặc OBS Studio.

## Cách chạy nhanh

Mỗi thư mục con là một ứng dụng độc lập. Mở thư mục game bạn muốn chạy và xem file `README.md` bên trong để cài đặt và cấu hình chi tiết:

- Với **`ban_do`**, **`chua_online_02`**, **`lop_hoc_chu`**: cài Node.js LTS rồi bấm đúp file `BAT-LIVE.bat` trong thư mục tương ứng.
- Với **`chua_online_01`**: mở terminal vào `chua_online_01/live`, chạy `npm install` rồi `npm start`.

## Lưu ý

- Các dự án sử dụng thư viện cộng đồng (`tiktok-live-connector`, `msedge-tts`, ...) không phải API chính thức của TikTok hay Microsoft.
- Người sử dụng tự chịu trách nhiệm về nội dung livestream, tuân thủ điều khoản của TikTok và các quy định pháp luật liên quan.
- File cấu hình cá nhân (`settings.json`, `.env*`), thư mục `node_modules/`, `dist/`, dữ liệu runtime (`lop_hoc_chu/data/`, `chua_online_02/uploads/`) được loại trừ qua `.gitignore`.
