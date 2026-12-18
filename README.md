# cam-view

CamView: phần mềm xem camera cho Windows, thay Vantech V1. Xem trực tiếp, xem lại, cấu hình tập trung cho đầu ghi Vantech V1 (iCatch), Dahua, Hikvision và camera ONVIF.

- Cài đặt và cách dùng: [HUONG-DAN.md](HUONG-DAN.md)
- Tải bộ cài mới nhất: mục [Releases](https://github.com/nhdthnh/cam-view/releases/latest), tệp `CamView-Setup.exe`

## Phát hành bản mới

```
node tools/release.js 1.7.1 "Ghi chú cho người dùng"
```

Lệnh ghi số phiên bản vào `lib/version.js`, tạo nhãn `v1.7.1` và đẩy lên GitHub. GitHub Actions (`.github/workflows/release.yml`) dựng `CamView-Setup.exe` trên Windows và tạo Release kèm mã SHA256. CamView đã cài hỏi GitHub lúc mở và mỗi 6 giờ; có bản mới thì quản trị thấy nút **Cập nhật** trên thanh trên cùng.
