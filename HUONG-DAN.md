# CamView

**Cài đặt**: bấm đúp `CamView-Setup.exe`, chọn thư mục và các tùy chọn (shortcut Desktop, menu Start, tự mở khi bật máy) rồi bấm Cài đặt. Không cần quyền quản trị, không cần cài gì thêm; máy cần có Edge hoặc Chrome. Cập nhật: chạy bộ cài mới đè lên, đăng nhập và video được giữ nguyên. Gỡ: Cài đặt Windows, Ứng dụng, Ứng dụng đã cài đặt, CamView.

**Bản 1.6.4**: sửa thứ tự camera trong view khi thêm nhiều kênh. Các view cũ bị lệch do tự nở lưới sẽ được tự sắp lại theo số đầu ghi và số kênh; view đã kéo thả thủ công được giữ nguyên.

Dữ liệu (đăng nhập, video, sao lưu) nằm trong thư mục `data` ở nơi cài, mặc định là `%LOCALAPPDATA%\Programs\CamView\data`. Chuyển máy thì chép `CamView-Setup.exe` sang, cài rồi đăng nhập lại.

- **Kết nối**: nhập địa chỉ IP (và tên gợi nhớ nếu muốn), hoặc bấm Tìm trong mạng để thấy các camera, đầu ghi Hikvision, Dahua và ONVIF cùng mạng. Phần mềm tự nhận ra hãng, số kênh, tên kênh và cổng RTSP. Nếu Windows hỏi về tường lửa thì chọn Cho phép.

  | Đầu ghi, camera | Trực tiếp, ghi về máy | Xem lại, tải từ đầu ghi | Cấu hình |
  |---|---|---|---|
  | Vantech V1 (iCatch) | Có | Có | Có |
  | Hikvision và hãng dùng nền Hikvision | Có | Có, tối đa 1× | Có |
  | Hikvision chỉ mở cổng 8000 (cần cài iVMS-4200 trên máy này) | Có | Có | Có |
  | Dahua và hãng dùng nền Dahua (KBVision...) | Có | Có, tối đa 1× | Có |
  | Hãng khác có ONVIF hoặc RTSP | Có | Chưa | Trên web của đầu ghi |

  Không nhận ra thì kiểm tra trên đầu ghi đã bật RTSP và ONVIF chưa (nhiều hãng tắt sẵn, và ONVIF có thể cần tài khoản riêng), hoặc nhập đường dẫn ở mục Đường dẫn RTSP riêng. Thiết bị chỉ xem được qua app đám mây, không có RTSP, thì không kết nối được.
- **Hikvision xem từ xa, chỉ mở cổng 8000**: nhập 8000 vào ô Cổng web. CamView dùng thư viện của iVMS-4200 đang cài trên máy; gỡ iVMS-4200 thì không vào được cổng này nữa.
- **Nhiều đầu ghi**: bấm Thêm đầu ghi, không giới hạn hãng. Camera của mọi đầu ghi hiện chung một danh sách bên trái. Rê chuột vào tên đầu ghi để sửa hoặc xoá khỏi CamView. Đầu ghi tắt máy thì phần mềm tự thử lại mỗi 30 giây; sai mật khẩu thì không thử lại, để tài khoản khỏi bị khoá.
- **Bỏ camera không dùng**: rê chuột vào tên camera, bấm thùng rác. Camera rời khỏi danh sách, các view, Xem lại và Cấu hình; không gửi gì tới đầu ghi. Kênh chưa gắn camera trên đầu ghi Dahua NVR được tự ẩn, gắn camera thì tự hiện ở lần kết nối sau. Bấm dòng "kênh đang ẩn" cuối danh sách để hiện lại.
- **View tự xếp**: bấm + View mới phía trên lưới, rồi:
  - kéo camera từ danh sách vào ô trống, hoặc bấm dấu cộng cạnh tên camera; dấu cộng cạnh tên đầu ghi thêm mọi camera của nó;
  - kéo ô này thả lên ô kia để đổi chỗ; kéo góc dưới bên phải để đổi cỡ ô;
  - bấm dấu X trên ô, hoặc kéo ô ra danh sách, để bỏ khỏi view;
  - các nút số bên dưới đổi cỡ lưới, tối đa 64 ô. Phím trái/phải và nút tự chuyển trang đi lần lượt qua các view.
  - View tự lưu trên máy này. Mục Tất cả camera luôn có đủ camera, cũng kéo thả để đổi chỗ được.
- **Xem**: bấm một camera trong danh sách để tìm nó trong lưới. Bấm đúp camera hoặc ô để xem riêng bằng luồng nét; bấm "Về lưới" hoặc Esc để trở lại.
- **Phóng to hình**: lăn chuột trên ô, bấm hai nút kính lúp ở góc ô, hoặc Ctrl + và Ctrl − (áp dụng cho ô đang rê chuột). Đang phóng to thì kéo để di chuyển hình; bấm số lần phóng ở góc trái hoặc Ctrl 0 để về cỡ thường. Dùng được cả ở Xem lại từ đầu ghi.
- **Tiết kiệm băng thông**: chuyển sang phần mềm khác quá 5 giây thì CamView ngừng lấy hình, bấm lại vào CamView là chạy tiếp. Nếu 3 phút không quay lại thì CamView thoát hẳn; đổi thời gian hoặc tắt ở mục Tự thoát trên thanh dưới. CamView không tự thoát khi đang ghi hình, đang tải bản ghi, đang tuần tra, đang nói hoặc đang sửa dở cấu hình. Muốn vừa làm việc khác vừa xem (ví dụ màn hình thứ hai), chọn "Ngưng hình: Chỉ khi thu nhỏ" ở thanh dưới. Ghi hình về máy không bị ngưng.
- **Tìm camera**: gõ tên vào ô phía trên danh sách, không cần dấu; ô bên cạnh lọc camera có kết nối hoặc đang ghi.
- **Bảng điều khiển**: chọn một camera rồi bấm Điều khiển ở góc dưới bên phải.
  - *Quay quét*: giữ nút để quay, phóng, lấy nét; thả ra là dừng. Chỉ hiện những mục camera báo có hỗ trợ.
  - *Điểm nhớ*: lưu hướng đang nhìn vào một số, sau đó bấm Gọi để quay về hướng đó. Điểm nhớ nằm trên đầu ghi hoặc camera.
  - *Tuần tra*: CamView lần lượt gọi các điểm nhớ đã nhập, dừng khi đóng CamView hoặc khi tự bấm quay.
  - *Nghe tiếng*: camera phải có micro và đã bật tiếng trong luồng đang xem.
  - *Giữ để nói*: tiếng từ micro máy tính phát ra loa của camera. Lần đầu cần cho phép dùng micro.

  | | Quay quét, điểm nhớ | Nghe | Nói |
  |---|---|---|---|
  | Vantech V1 (iCatch) | Có, tự bật từng camera, không xoá được điểm nhớ | Có | Chưa |
  | Hikvision | Có | Có | Có, camera dùng chuẩn tiếng G.711 |
  | Dahua | Có | Có | Có |
  | Hãng khác có ONVIF | Có, không chỉnh nét và độ mở | Có | Có, nếu camera mở đường nhận tiếng qua RTSP |

  Hikvision kết nối bằng cổng 8000 cần cài iVMS-4200 trên máy này.

  Bấm nút mũi tên ở góc trên bảng điều khiển để thu gọn bảng thành một dải hẹp, hình rộng thêm; bấm lại mũi tên hoặc tên camera trên dải để mở. CamView nhớ lựa chọn này.
  Đầu ghi Hikvision, Dahua không báo camera có quay quét thì cũng có nút Bật quay quét để tự bật. Các lệnh quay gần đây và lỗi nằm trong `data/ptz.txt`.

  Đầu ghi Vantech không cho biết camera nào quay được, nên quản trị phải bấm Bật quay quét cho từng camera có động cơ. Chỉ dùng với camera IP gắn qua đầu ghi. Nếu đầu ghi không trả lời một lệnh quay, CamView ngưng gửi lệnh quay tới nó cho tới khi Thoát và mở lại.
- **Người dùng CamView**: bấm Người dùng ở góc trên. Tạo tài khoản quản trị trước, sau đó thêm người xem, chọn camera và quyền cho từng người (xem lại, ghi hình, quay quét, nghe, nói). Khi chưa có tài khoản nào thì CamView không hỏi đăng nhập.
  - Tài khoản này chỉ dùng trong CamView trên máy này, không phải tài khoản của đầu ghi.
  - Nó không ngăn được người dùng chung tài khoản Windows mở thẳng các tệp trong thư mục `data`. Cần chặn hẳn thì cho người xem dùng máy khác hoặc tài khoản Windows khác.
  - Quên mật khẩu quản trị: bấm Thoát, mở `data/config.json`, xoá mục `users`, rồi mở lại CamView và tạo lại tài khoản.
- **Phím tắt**: Phím trái/phải chuyển trang, F mở toàn màn hình.
- **Ghi hình**: lưu luồng nét vào `data/media` trên máy này, mỗi tệp 10 phút, chỉ có hình, không có tiếng. Đóng cửa sổ thì việc ghi vẫn chạy; nút Thoát mới dừng hẳn. Tự dừng ghi khi ổ đĩa còn dưới 5 GB. Phần mềm không tự xoá tệp cũ.
- **Xem lại trên đầu ghi** (Vantech V1, Hikvision, Dahua): mục Xem lại, chọn camera và giờ, hoặc bấm vào thanh thời gian. Nút −1 phút, −10 giây, +10 giây, +1 phút để tua. Nút Nghe tiếng phát tiếng của bản ghi khi xem ở tốc độ 1× (camera phải có micro; Vantech V1 chưa có tiếng).
- **Tải bản ghi về máy**: chọn Tải về máy từ ngày giờ nào đến ngày giờ nào (tối đa 7 ngày), bấm Tải về rồi chọn thư mục lưu (CamView nhớ thư mục lần trước). Mỗi giờ thành một tệp MP4; chỉ tệp lưu trong thư mục `data/media` của CamView mới hiện ở mục Trên máy này; bấm Dừng tải thì các giờ đã xong vẫn còn. Hikvision, Dahua gửi bản ghi theo tốc độ thật nên tải 1 giờ mất khoảng 1 giờ; Vantech V1 nhanh hơn. Tệp tải về và tệp ghi hình trên máy có tiếng nếu camera có micro (Hikvision, Dahua; tiếng G.711 được đổi sang PCM, tiếng AAC giữ nguyên). Vantech V1 chưa có tiếng. Tệp ghi trước bản 1.7.4 không có tiếng.
- **Cấu hình Dahua và Hikvision**: cùng một trang, chọn đầu ghi ở góc trên bên trái. Đầu ghi Hikvision xem bằng RTSP nhưng không mở cổng web thì cấu hình đi qua cổng 8000, cần iVMS-4200 trên máy này; lệnh và mã lỗi nằm trong `data/cau-hinh.txt`. Khác với Vantech V1 ở các điểm:
  - bitrate chọn theo kbps; bảng hiện giá trị đang cài đặt, không phải số đo thật;
  - quyền tài khoản theo nhóm có sẵn, không chọn từng camera; xoá tài khoản thay vì khóa;
  - không đổi được IP từng camera, không đặt giờ riêng từng camera, không tìm bản ghi cũ nhất; Hikvision không đổi được chế độ ghi đè ổ cứng.
- **Cấu hình, phần Camera** (mô tả theo Vantech V1): bảng chung cho mọi camera. Bấm một dòng để sửa một camera, giữ Ctrl hoặc đánh dấu ô vuông để sửa nhiều camera cùng lúc.
  - *Phân giải, FPS*: ba nút chọn nhanh (nhẹ ổ cứng, cân bằng, nét nhất), hoặc tự chọn độ phân giải, khung hình/giây, mức bitrate 1-10, CBR/VBR, H.264/H.265 cho luồng chính và luồng phụ.
  - *Hình ảnh*: độ sáng, tương phản, độ đậm màu, độ nét, chế độ ngày/đêm. Chỉ hiện những mục camera hỗ trợ.
  - *IP, ngày giờ*: IP, mặt nạ mạng, gateway, DNS của từng camera; đặt giờ đầu ghi, đặt giờ camera, cho đầu ghi tự lấy giờ từ Internet.
  - *Tên, ghi hình*: tên của một hay nhiều kênh, hiện tên, hiện ngày giờ, ghi liên tục, ghi kèm âm thanh.
  - Mỗi lần lưu, phần mềm giữ bản cũ trong `data/sao-luu-cau-hinh`, ghi vào đầu ghi rồi đọc lại để đối chiếu. Nút Hoàn tác lần lưu trả lại bản trước đó.
  - Chưa có trong phần mềm, cần làm trên màn hình đầu ghi: thêm/xoá camera, mật khẩu camera, cổng mạng, định dạng (format) ổ cứng, vùng phát hiện chuyển động, vùng che, lịch ghi theo giờ, lịch tự khởi động lại.
- **Cấu hình, phần Đầu ghi**:
  - *Ổ cứng*: dung lượng, còn trống, nhiệt độ, số giờ chạy, sector hỏng, ước tính số ngày lưu được, tìm bản ghi cũ nhất, chọn ghi đè hay dừng ghi khi ổ đầy.
  - *Tài khoản*: thêm, sửa, khóa tài khoản, chọn camera và quyền; đổi mật khẩu admin. Mật khẩu admin không có Hoàn tác.
  - *Hệ thống*: tên đầu ghi, IP của đầu ghi (phải cùng mạng với IP cũ, không có Hoàn tác), khởi động lại đầu ghi.
- **Mất điện khi đang ghi**: đoạn đang ghi dở (tệp `.part`) không xem được, các đoạn trước đó vẫn còn.
- **Mật khẩu**: được Windows mã hoá trong `data/config.json`, chỉ tài khoản Windows này mở được.
- **Không lên hình**: xem `data/chan-doan.txt`. Tệp này đã che mật khẩu.

## Cập nhật

CamView hỏi GitHub (kho nhdthnh/cam-view) lúc mở và mỗi 6 giờ. Có bản mới thì tài khoản quản trị thấy nút **Cập nhật x.y.z** cạnh nút Thoát; để chuột lên nút để xem bản mới có gì. Bấm nút thì CamView tải bộ cài, đối chiếu mã SHA256 mà GitHub ghi, đóng lại, cài vào đúng thư mục cũ, giữ nguyên shortcut, đăng nhập và cấu hình, rồi tự mở lại. Không cập nhật được khi đang ghi hình hoặc đang tải bản ghi.

Chạy thử không cần đầu ghi: `node tools/test/mock-dvr.js`, rồi kết nối tới 127.0.0.1, cổng web 8081, RTSP 8554, tài khoản test / test123.

Đầu ghi iCatch giả: `node tools/test/mock-icatch.js`, cổng web 8082, cùng tài khoản. Hikvision, Dahua, ONVIF giả: `node tools/test/mock-brands.js`, cổng web 8083, 8084, 8085. Hikvision cổng riêng giả: đặt biến `CAMVIEW_HIKBRIDGE` trỏ tới `tools/test/mock-hikbridge.js`, cổng 8098.

Đóng gói lại bộ cài sau khi sửa mã nguồn (trong thư mục `camview`, cần Node.js 25.5 trở lên): `node tools/build-setup.js`. Chỉ cần file exe chạy thẳng: `node tools/build-exe.js`.
