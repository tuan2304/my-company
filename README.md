# My Company

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Một công ty AI ngay trên máy tính của bạn.** Bạn viết điều mình muốn. Giám đốc lên kế hoạch, các team cùng làm, bạn duyệt rồi mới nhận kết quả.

[![Xem video giới thiệu](docs/images/video.jpg)](docs/video/gioi-thieu.mp4)

*Bấm vào hình để xem video (54 giây). Hình ảnh và video quay bằng dự án mẫu "Tiệm bánh Mây" và dữ liệu dựng sẵn.*

[Vì sao có nó](#vì-sao-có-nó) · [Dùng thế nào](#dùng-thế-nào) · [Cài đặt](#cài-đặt) · [Cách hoạt động](#cách-hoạt-động) · [An toàn](#an-toàn) · [Tài liệu](#tài-liệu)

## Vì sao có nó

Dùng Claude Code cho việc lớn, bạn phải ngồi canh từng phiên, tự chia việc, tự kiểm tra. My Company tổ chức AI thành một công ty nhỏ để bạn chỉ còn hai việc: **nói mình muốn gì** và **duyệt**.

- **Một ô để giao việc.** Không cần tiêu đề, tiêu chí hay chọn người. Giám đốc lo hết.
- **Không chỉ làm web và app.** Bài Word, slide PowerPoint, bảng Excel, báo cáo nghiên cứu có ghi nguồn, bài đăng, poster, video ngắn. Kết quả là file mở được ngay.
- **Làm song song.** Mỗi nhân viên một nhánh git riêng, không đụng tới code bạn đang viết dở.
- **Gửi ảnh và tài liệu.** Khoanh đỏ chỗ cần sửa trên ảnh chụp, hoặc gửi kèm file Word, Excel, PDF.
- **Thấy ngay đã đổi gì.** Ảnh trước và sau của từng trang, và nút mở thử trang trước khi nhận. Nhận rồi không ưng thì hoàn tác.
- **Chưa ưng thì nhắn sửa thêm.** Nhân viên làm tiếp ngay trên bản đó, không làm lại từ đầu.
- **Nói một lần là nhớ.** Bạn bảo "đừng dùng màu tím", lần sau cả công ty tự tránh, ở mọi dự án.
- **Giao và duyệt qua Telegram.** Nhắn việc, gửi ảnh, bấm duyệt mà không cần mở app.
- **Việc nhỏ thì làm nhanh, chỉ muốn hỏi thì hỏi.** Giao thẳng cho một nhân viên, hoặc hỏi Giám đốc về dự án mà không ai sửa gì.
- **Ghi chú của riêng bạn.** Tự lưu, nhân viên không đọc được, chọn một đoạn là giao thành việc.
- **Đọc Gmail ngay trong app.** Chỉ đọc, đăng nhập bằng Google, cần thì giao một thư thành việc.
- **Tự khám web mỗi tuần.** Tìm trang lỗi, link hỏng, ảnh nặng rồi ghi vào Ý tưởng để bạn chọn giao.
- **Đưa web lên mạng bằng một nút.** Vercel, Cloudflare, Netlify hoặc lệnh riêng của bạn.
- **Nhiều dự án cùng chạy.** Mở dự án khác thì dự án kia vẫn làm tiếp ở phía sau.
- **Biết trước tốn bao nhiêu, và hẹn giờ chạy.** Ước tính hạn mức từ chính các việc bạn đã giao; để dành việc nặng cho ban đêm, và chừa sẵn một phần hạn mức cho bạn tự dùng.
- **Gửi link để làm theo.** Dán link một trang web bạn thích, công ty tự mở xem rồi đưa cho cả team.
- **Tự bấm thử như khách.** Nhân viên mở trang của dự án, bấm nút, nhập chữ, chụp ảnh ở cỡ máy tính và điện thoại.
- **Đúng người đúng model.** Việc dễ dùng Haiku, bình thường dùng Sonnet, khó dùng Opus, tự chấm ở từng bước.
- **Dùng gói AI bạn đang có, không cần khóa API.** Claude, Codex (ChatGPT) hay Antigravity (Google), chỉ cần một là đủ; liên kết nhiều thì hết hạn mức bên này tự chuyển sang bên kia. Gói nào cũng được, công ty dùng đúng phần gói đó cho phép.

![Văn phòng đang làm việc](docs/images/van-phong-chay.gif)

*Văn phòng phản ánh việc thật: ai đọc code thì ra thư viện, ai chạy lệnh thì vào phòng server. Quanh công ty là khu phố có xe cộ và đèn giao thông; mỗi nhân viên có một nhà nhỏ ở đó, bấm vào là thấy bên trong, rảnh hoặc tối thì họ đi bộ về.*

## Dùng thế nào

| 1. Viết điều bạn muốn | 2. Duyệt kế hoạch |
|---|---|
| ![Ô giao việc](docs/images/01-giao-viec.png) | ![Kế hoạch chờ duyệt](docs/images/02-duyet-ke-hoach.png) |
| Bấm **Thêm công việc**, viết như đang nhắn tin. | Kế hoạch viết bằng lời thường. Bạn chưa duyệt thì chưa ai làm gì. |

| 3. Xem mọi người làm | 4. Nhận báo cáo |
|---|---|
| ![Tin nhắn giữa các nhân viên](docs/images/07-tin-nhan.png) | ![Báo cáo kết quả](docs/images/05-duyet-ket-qua.png) |
| Ai giao việc cho ai, ai hỏi gì, bài nào bị trả lại. | Được gì, còn thiếu gì. Duyệt xong, bấm **Đưa vào dự án** để lấy code về. |

Ngoài ra còn bảng kanban, tải của từng team, việc định kỳ, báo cáo tuần, giao diện ban đêm và duyệt việc từ điện thoại.

## Cài đặt

**Cần có:** [Node.js](https://nodejs.org) 22.13 trở lên, [git](https://git-scm.com), và Claude Code đã đăng nhập bằng tài khoản **claude.ai** (gõ `claude` một lần để đăng nhập).

```bash
git clone https://github.com/tuan2304/my-comany.git my-company
cd my-company
npm install
```

**Mở như một app (Windows):** bấm đúp **`Cai-app.cmd`**. Desktop và menu Start sẽ có biểu tượng My Company. Từ đó chỉ cần bấm biểu tượng, không phải gõ lệnh. Đóng cửa sổ thì công ty vẫn chạy ngầm; muốn dừng hẳn thì vào menu **My Company → Tắt hẳn My Company**. Vừa tải bản mới về (`git pull`) thì app tự báo, bấm **Cập nhật** là xong.

**Hoặc chạy bằng lệnh:** `npm start`, rồi mở http://localhost:4310. Dừng bằng `Ctrl+C`.

Lần mở đầu tiên mất khoảng một phút để dựng giao diện. App tự mở **Hướng dẫn** với từng bước đầu tiên; mở lại lúc nào cũng được ở menu **Hướng dẫn** trên cùng hoặc trong **Cài đặt**. Tóm tắt:

1. Bấm **Thêm thư mục** ở thanh bên và chọn thư mục dự án của bạn. Chưa có git thì công ty tạo giúp (có hỏi trước).
2. Khai lệnh nhân viên được chạy, ví dụ `npm test`, trong hồ sơ dự án. **Chưa khai thì họ không chạy được lệnh nào, kể cả test.** Có sẵn câu lệnh mẫu để nhờ AI điền giúp: [Hồ sơ dự án](docs/CAI-DAT.md#hồ-sơ-dự-án).
3. Thử một việc nhỏ: *"Chạy thử toàn bộ test rồi báo lại cái nào hỏng, không sửa code"*.

### Dùng từ điện thoại

Cài app Tailscale trên điện thoại và đăng nhập, rồi trên máy tính bấm đúp **`Cai-dien-thoai.cmd`** và làm theo cửa sổ hiện ra. Chỉ thiết bị trong tài khoản Tailscale của bạn vào được, và vẫn phải nhập PIN. Máy tính phải bật.

### Nối Telegram

Mở **Cài đặt**, mục **Telegram**, làm theo ba bước ở đó. Mã bot chỉ dán vào app trên máy tính, đừng gửi cho ai.

### Liên kết thêm ChatGPT (Codex)

1. Mở cửa sổ lệnh, chạy `npm install -g @openai/codex`.
2. Gõ `codex` và chọn đăng nhập bằng tài khoản ChatGPT.
3. Trong My Company, mở **Liên kết AI**, bấm **Kiểm tra lại các AI trên máy này**, rồi **Liên kết** ở thẻ Codex.

Codex làm được mọi vai, kể cả Giám đốc và Trưởng nhóm, nên hết hạn mức Claude thì cả công ty vẫn chạy. Muốn Codex được dùng trước thì bấm **Ưu tiên cao hơn**.

### Liên kết thêm Antigravity (Google)

1. Cài Antigravity CLI, mở cmd, gõ `agy` và đăng nhập bằng tài khoản Google.
2. Gõ `agy update` nếu công ty báo bản đang có quá cũ (cần từ 1.5.27).
3. Trong My Company, mở **Liên kết AI**, bấm **Kiểm tra lại các AI trên máy này**, rồi **Liên kết** ở thẻ Antigravity.

Antigravity cũng làm được mọi vai. Công ty tự chọn model theo danh sách tài khoản của bạn đang có. Nếu một việc báo "Bộ chặn file của công ty không chạy được bên trong Antigravity", hãy mở cmd trong thư mục dự án, gõ `agy`, chọn tin cậy thư mục rồi giao lại.

Có gì trục trặc, chạy `npm run doctor`: nó soát từng thứ và nói cách sửa.

## Cách hoạt động

```mermaid
flowchart LR
    A([Bạn viết yêu cầu]) --> B[Giám đốc đọc code,<br/>đặt tiêu chí, chia việc]
    B --> C{{Bạn duyệt kế hoạch}}
    C -->|Duyệt| D[Trưởng nhóm chia nhỏ<br/>cho nhân viên]
    C -->|Góp ý| B
    D --> E[Nhân viên làm song song,<br/>mỗi người một nhánh git]
    E --> F[Trưởng nhóm duyệt bài<br/>hoặc trả lại]
    F --> G[Ghép lại, Giám đốc<br/>chạy test, bấm thử, báo cáo]
    G --> H{{Bạn duyệt kết quả}}
    H -->|Duyệt| I([Bấm Đưa vào dự án])
```

| Vai trò | Được làm gì |
|---|---|
| **Giám đốc** | Chỉ đọc code. Lập kế hoạch, chia việc cho các team, kiểm tra kết quả |
| **Trưởng nhóm** | Chỉ đọc code. Chia nhỏ việc, duyệt hoặc trả bài |
| **Nhân viên** | Sửa code trong thư mục của team mình, hỏi khi vướng |
| **Kỹ thuật viên** | Đội cứu hộ: nhận việc đã lỗi mà hệ thống không tự cứu được, gỡ xung đột khi ghép |

Có sẵn 13 team: Ban giám đốc, Backend, Frontend, Chất lượng, DevOps, Thiết kế, Bảo mật, Báo cáo, Kỹ thuật, và bốn team làm việc ngoài code: Tài liệu, Nghiên cứu, Marketing, Hình ảnh. Mỗi team là một thư mục Markdown trong `teams/`, sửa hay thêm team không cần đụng code. Mỗi vai trò có skill riêng, và hệ thống **bắt buộc** dùng skill trước khi sửa và trước khi nộp bài.

## An toàn

- **Không tự đẩy code lên mạng.** Code chỉ vào dự án khi bạn bấm **Đưa vào dự án**, và chỉ lên GitHub hay lên web thật khi chính bạn bấm.
- **Không đọc được bí mật.** Nhân viên không mở được `.env`, `.git` hay file ngoài thư mục làm việc.
- **Chỉ chạy lệnh bạn cho phép**, khai trong hồ sơ dự án.
- **Không tự do lên mạng.** Người viết code không lên mạng, công ty chỉ mở những link do chính bạn dán. Riêng nhân viên team Nghiên cứu và Marketing được tìm và đọc trang web công khai, và họ không chạy được lệnh nào.
- **Chỉ máy bạn vào được.** Dùng từ điện thoại phải qua Tailscale và có PIN. Telegram chỉ nghe đúng một người đã ghép mã.
- **Tự sao lưu mỗi ngày** lịch sử công việc và cài đặt sang chỗ bạn chọn, giữ 7 bản.
- **Skill phải được duyệt.** File skill bị sửa sau khi duyệt sẽ không được nạp.

Cần biết trước: test và bản chạy thử của dự án là code thật chạy trên máy bạn, giống như khi bạn tự gõ `npm test` hay `npm run dev`.

## Tài liệu

| Bạn muốn | Xem |
|---|---|
| Hướng dẫn từng bước, xử lý việc bị lỗi, tìm hiểu từng tính năng | [Hướng dẫn chi tiết](docs/HUONG-DAN-CHI-TIET.md) |
| Chỉnh hồ sơ dự án, lệnh được phép, thêm team, thêm skill | [Cài đặt nâng cao](docs/CAI-DAT.md) |
| Duyệt việc từ điện thoại | [Tailscale và PIN](docs/HUONG-DAN-CHI-TIET.md#dùng-từ-xa-bằng-điện-thoại-tailscale--pin) |
| Sửa một lỗi hay gặp | [Lỗi thường gặp](docs/CAI-DAT.md#lỗi-thường-gặp) |

## Phát triển

```bash
npm run dev         # chạy giao diện ở chế độ phát triển
npm test            # hơn 500 bài kiểm thử, dùng Claude giả nên không tốn hạn mức
npm run lint
npm run typecheck
```

## Giấy phép

Mã nguồn của dự án này phát hành theo [giấy phép MIT](LICENSE): bạn được dùng, sửa, phân phối và dùng cho mục đích thương mại, miễn là giữ nguyên thông báo bản quyền.

Các skill trong `skills/library/` là của tác giả gốc và **giữ giấy phép riêng** của họ (Apache-2.0, MIT, CC BY-SA 4.0; xem bảng ở mục [Skill từ GitHub](docs/HUONG-DAN-CHI-TIET.md#skill-từ-github) của hướng dẫn chi tiết). Giấy phép MIT của dự án không áp dụng cho các skill đó.
