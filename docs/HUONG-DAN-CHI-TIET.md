# My Company: hướng dẫn chi tiết

Tài liệu tham khảo đầy đủ cho từng tính năng. Phần giới thiệu, cách hoạt động tổng quan và hướng dẫn cài đặt nằm ở [README](../README.md); chỉnh hồ sơ dự án, lệnh được phép, điện thoại, biến môi trường xem [Cài đặt nâng cao](CAI-DAT.md).

**Mục lục:** [Cách dùng từng bước](#cách-dùng-từng-bước) · [Cách hoạt động chi tiết](#cách-hoạt-động) · [Yêu cầu cho cả công ty](#yêu-cầu-cho-cả-công-ty) · [Văn phòng](#văn-phòng) · [Việc lớn cho một team](#việc-lớn-cho-một-team) · [Thi đấu skill](#thi-đấu-skill-so-sánh-hai-bộ-skill) · [Nhân viên hỏi nhau](#nhân-viên-hỏi-nhau) · [Mẫu việc và việc định kỳ](#mẫu-việc-và-việc-định-kỳ) · [Báo cáo tuần](#báo-cáo-tuần) · [Dùng từ xa bằng điện thoại](#dùng-từ-xa-bằng-điện-thoại-tailscale--pin) · [Thông báo](#thông-báo-khi-có-việc-chờ-bạn) · [Cấu hình](#cấu-hình) · [Skill từ GitHub](#skill-từ-github)

## Cách dùng từng bước

Ví dụ: bạn muốn thêm tính năng đăng nhập bằng email.

### 1. Giao yêu cầu

Bấm **Thêm công việc**, viết điều bạn muốn, rồi bấm **Giao cho Giám đốc** (hoặc `Ctrl+Enter`). Chỉ có một ô: tên yêu cầu, tiêu chí hoàn thành, chọn team và cỡ việc đều do Giám đốc lo. Mẫu có sẵn nằm ở **Mẫu & lịch**.

![Form giao yêu cầu](images/01-giao-viec.png)

### 2. Duyệt kế hoạch (điểm dừng 1)

Giám đốc đọc code, chốt hợp đồng chung (đường dẫn API, dữ liệu vào ra, mã lỗi) và chia việc cho các team. **Chưa duyệt thì chưa ai làm gì.** Đọc kế hoạch rồi bấm **Duyệt kế hoạch**, hoặc ghi nhận xét và bấm **Từ chối, lập lại** (Giám đốc lập lại, tối đa 2 lần).

![Kế hoạch chờ duyệt](images/02-duyet-ke-hoach.png)

### 3. Xem công ty làm việc

Văn phòng luôn nằm sau các cửa sổ. Mỗi nhân viên chạy trong worktree và nhánh git riêng; trên màn hình bạn thấy ai đang đọc code, chạy lệnh, sửa file, chờ duyệt bài. Bấm vào một người để xem việc của họ.

![Văn phòng ban ngày](images/van-phong.png)

![Văn phòng ban đêm](images/04-van-phong-2d.png)

Thanh bên cho cùng dữ liệu theo cách khác: **Bảng kanban**, **Tải của team**, **Tin nhắn** giữa các nhân viên.

![Tin nhắn giữa các nhân viên](images/07-tin-nhan.png)

### 4. Duyệt kết quả (điểm dừng 2)

Khi mọi team xong, kết quả được ghép vào nhánh `company/epic<số>`. Giám đốc đọc code, chạy test và báo cáo. Bạn xem báo cáo, bấm **Duyệt kết quả** hoặc **Không duyệt** (kèm lý do).

![Duyệt kết quả](images/05-duyet-ket-qua.png)

### 5. Lấy kết quả về dự án

Công cụ **không bao giờ push**. Khi một việc lẻ, việc lớn hoặc yêu cầu đã **xong**, màn chi tiết của nó có khối **Đưa vào dự án**: bấm một lần, rồi bấm **Xác nhận** thì nhánh `company/...` được gộp (`git merge --no-ff`) vào nhánh đang mở ở thư mục dự án.

Việc lớn nằm trong một yêu cầu đã **kết thúc** (xong, cần xem, lỗi hay bị dừng) cũng có khối này, miễn nó đã có nhánh gộp (kể cả việc lớn "cần xem" mới được duyệt một phần): bạn nhận phần của từng team mà không phải gộp tay bằng git. Yêu cầu còn đang chạy thì chưa đưa riêng được. Ngược lại, nút **Duyệt kết quả** của yêu cầu bị chặn kèm lý do khi nhánh gộp không khác mã gốc (duyệt là đóng yêu cầu mà không nhận được gì): hãy xem lại từng việc của team rồi **Không duyệt** kèm nhận xét, hoặc dừng yêu cầu.

Nút chỉ chạy khi bạn bấm, và hệ thống kiểm tra trước, nói rõ nếu chưa đưa được:

- Thư mục dự án đang có file sửa chưa commit: **từ chối**, không đụng vào file nào (code bạn đang viết dở không bị lẫn). Hãy commit hoặc stash trước.
- Gộp sẽ xung đột: báo trước các file xung đột và **từ chối**. Thư mục dự án không bị dở dang trạng thái gộp.
- Đang "detached HEAD", hoặc dở một lần gộp/rebase/cherry-pick: từ chối.
- Việc con của một việc lớn, hoặc việc lớn nằm trong một yêu cầu, không đưa riêng: chúng đi cùng việc lớn hoặc yêu cầu chứa nó.

Vẫn dùng git bằng tay được, nhất là khi muốn xem kỹ trước:

```
git diff main company/epic<số>        # xem
git merge company/epic<số>            # lấy về nếu ưng ý
```

(Việc lớn dùng nhánh `company/job<số>`, việc lẻ dùng `company/<tên>-task<số>`.)

### Khi có thứ cần bạn

Khối **Cần bạn quyết** ở đầu trang liệt kê kế hoạch hoặc kết quả đang chờ, việc có xung đột hay vượt giới hạn, **việc bị lỗi** và **nhân viên đang hỏi bạn**. Tiêu đề tab hiện số việc chờ và có tiếng chuông nhẹ. Hết hạn mức thì cả công ty nghỉ, tới giờ hạn mức hồi thì tự làm tiếp.

### Khi nhân viên bị lỗi

Việc "làm" bị lỗi (hết lượt, quá giờ, tiến trình thoát, Trưởng nhóm trả bài hết lần...) không còn chỉ hiện chữ "Lỗi". Mở việc đó sẽ thấy khối **Việc bị lỗi** nói rõ **chuyện gì đã xảy ra, vì sao thường như vậy**, vài dòng nhật ký cuối và **phần nhân viên đã làm** (thống kê và diff). Bạn chọn một trong các phương án (chỉ hiện phương án dùng được lúc đó), một số cho phép **dặn thêm** nhân viên:

| Phương án | Làm gì |
|---|---|
| **Làm tiếp** | Cùng phiên cũ (`--resume`), không mất phần đã làm, được thêm một nửa số lượt và thời gian (tối đa gấp ba). |
| **Nâng model rồi làm tiếp** | Như trên nhưng dùng model mạnh hơn (haiku → sonnet → opus). |
| **Làm lại từ đầu** | Nhánh và phiên mới (`company/<tên>-task<số>-2`); nhánh cũ vẫn giữ để xem, thư mục làm việc cũ được dọn. Lời dặn đi kèm đề bài gốc. |
| **Nhận phần đã làm** | Việc lẻ coi như xong với phần hiện có; việc con của việc lớn thì nộp bài cho Trưởng nhóm duyệt. |
| **Bỏ qua** | Đóng việc lại, nhánh vẫn giữ. |

- **Hệ thống tự cứu trước khi gọi bạn** (một lỗi không còn giết cả yêu cầu):
  - *Tiến trình `claude` tự thoát* (mạng chập chờn, máy ngủ đông): tự làm tiếp đúng phiên cũ **một lần** sau 30 giây.
  - *Hết lượt hoặc quá giờ*: nếu còn bậc model thì nâng một bậc; nếu không, lưu tạm phần đã làm rồi **tự cho làm tiếp một lần** (phiên cũ, thêm lượt, kèm lời nhắc "ưu tiên nộp bài, đừng đọc dò thêm"). Vẫn chưa xong mà đã có file thay đổi và là việc con của việc lớn thì **nộp bài "chưa xong"** cho Trưởng nhóm: Trưởng nhóm được báo rõ và chọn duyệt (phần đã làm dùng được) hay trả lại kèm danh sách việc còn thiếu để nhân viên làm tiếp.
  - *Việc con lỗi mà không để lại bài* (tiến trình thoát hai lần, engine báo lỗi, lỗi nội bộ, hết lượt với 0 file): **tự giao lại một lần** cho người khác còn chỗ trong team, phiên mới, kèm ghi chú lý do lần trước lỗi; không còn ai rảnh thì cùng người đó làm lại từ đầu. Trưởng nhóm đã trả bài hết số lần thì không tự giao lại, vì đó là quyết định của con người.
  - *Báo có file thay đổi mà nhánh trống* (ghi nhầm chỗ, bị `.gitignore`, mất commit): việc bị đánh lỗi "Báo có file thay đổi nhưng nhánh trống" thay vì đưa Trưởng nhóm duyệt một bài rỗng. Báo cáo của nhân viên vẫn giữ để bạn xem; bạn chọn làm tiếp hoặc làm lại.
- **Thẻ việc lỗi nói ngay có gì để cứu:** trong bảng Công việc, việc lỗi mà nhánh đã có file thay đổi ghi "còn bài dở, N file"; màn chi tiết liệt kê các file đó và đưa phương án nên chọn (thường là **Làm tiếp**) lên đầu.
- **Việc được chia nhỏ từ đầu:** Trưởng nhóm bị buộc chia việc con tối đa khoảng 3 file hoặc 1 API/1 màn hình (phạm vi quá 6 mục bị từ chối) và được báo ngân sách lượt của nhân viên; Giám đốc được dặn tách yêu cầu to thành nhiều việc theo bước (migration, API, giao diện) với `depends_on`. Đề bài của Trưởng nhóm có sẵn **bản đồ file** thư mục của team, đề bài của nhân viên có bản đồ file trong phạm vi việc con, để không ai tốn hàng chục lượt dò thư mục.
- **Việc con của việc lớn**: nếu việc lớn còn đang chạy, bạn cứu được ngay. Nếu việc lớn đã kết thúc ở "Cần bạn xem" hoặc "Lỗi", xử lý việc con sẽ **mở lại việc lớn**; xong thì hệ thống gộp lại sang nhánh mới `company/job<số>-2` (nhánh gộp cũ vẫn giữ). Việc lớn lỗi vì Trưởng nhóm chưa chia được việc thì có nút **Cho Trưởng nhóm lập kế hoạch lại**. Việc lớn nằm trong một yêu cầu cũng cứu được như vậy, miễn yêu cầu đang chạy, cần xem hoặc lỗi (xem bên dưới).
- Việc lỗi, việc lớn lẻ lỗi và yêu cầu lỗi đều vào khối "Cần bạn quyết" và có **thông báo đẩy** như kế hoạch chờ duyệt.

#### Team Kỹ thuật (đội cứu hộ)

Team Kỹ thuật (`teams/technical`, mặc định có **Kiên** và **Trí**) dùng model mạnh nhất (`opus`, suy luận `high`, 80 lượt, 60 phút). Team này **không tham gia giao việc**: không có Trưởng nhóm, Giám đốc không giao việc cho họ, Trưởng nhóm không chia việc con cho họ, đồng nghiệp không hỏi được họ, và bạn cũng không giao việc lẻ cho họ. Kỹ thuật viên ngồi trong **Phòng Kỹ thuật** ở tầng 2 của văn phòng.

Họ chỉ nhận **ca lỗi**, theo thứ tự sau khi hệ thống đã tự cứu hết cách:

1. **Việc lỗi**: tiến trình thoát hai lần, Claude báo lỗi, lỗi nội bộ, hết lượt hoặc quá giờ sau khi đã tự làm tiếp, "báo có file mà nhánh trống". Với việc con, hệ thống **tự giao lại cho đồng nghiệp trước**; vẫn lỗi mới tới Kỹ thuật.
2. **Bị Trưởng nhóm trả bài hết số lần**: kỹ thuật viên sửa theo nhận xét lần cuối rồi nộp lại.
3. **Xung đột khi gộp nhánh**: gộp việc con của việc lớn, ghép kết quả các team của yêu cầu, hoặc dựng mã gốc cho việc phụ thuộc.

Cách làm:

- **Tiếp quản đúng việc đang lỗi**, không tạo việc mới: kỹ thuật viên làm tiếp trên phần người trước đã làm (cùng nhánh), phiên mới, kèm **hồ sơ ca lỗi** (lỗi gì, hệ thống đã thử gì, nhật ký cuối, nhận xét của Trưởng nhóm, báo cáo lần cuối). Họ chỉ được sửa trong **phạm vi của việc gốc** (thư mục team gốc, phạm vi việc con) và theo quy tắc của vai trò gốc. Bài nộp đi qua Trưởng nhóm duyệt như thường; Trưởng nhóm thấy rõ "kỹ thuật viên, tiếp quản việc của ...".
- **Gỡ xung đột**: hệ thống gộp sẵn nhánh bị xung đột vào một thư mục làm việc (còn dấu `<<<<<<<`), kỹ thuật viên gỡ sao cho giữ đủ ý của cả hai phía, chạy test, rồi hệ thống commit và **gộp lại bằng nhánh đã gỡ**. Trong lúc gỡ, việc lớn/yêu cầu ở trạng thái "Kỹ thuật đang gỡ xung đột". Còn sót dấu xung đột thì hệ thống không commit và trả về cho bạn.
- **Mỗi việc chỉ tự chuyển một lần** (mỗi nhánh xung đột một lần, tối đa ba lần cho một việc lớn/yêu cầu) để không tốn quá nhiều hạn mức. Kỹ thuật viên cũng không cứu được thì việc mới vào "Cần bạn quyết"; khối xử lý lỗi ghi rõ "Kỹ thuật viên ... đã tiếp quản mà vẫn lỗi". Thông báo đẩy "việc bị lỗi" chỉ gửi khi việc thật sự về tay bạn.
- Không chuyển: lỗi do máy hoặc cấu hình (không có lệnh claude, engine không hỗ trợ, nhân viên bị xóa), lượt của Trưởng nhóm/Giám đốc (đó là việc giao việc/đánh giá), Trưởng nhóm không kết luận được, việc thi đấu skill.
- **Nút tay**: khối xử lý lỗi của việc có **Chuyển cho Kỹ thuật** (nhận lời dặn, bấm được cả khi đã chuyển một lần). Việc lớn/yêu cầu dừng vì xung đột có **Nhờ Kỹ thuật gỡ xung đột**.
- **Bật/tắt**: menu **Công ty > Team Kỹ thuật tự cứu việc lỗi** ở thanh trên cùng (hoặc biến môi trường `COMPANY_TECH_AUTO=0`). Tắt thì việc lỗi về thẳng tay bạn như trước, các nút tay vẫn dùng được.

#### Khi Trưởng nhóm hoặc Giám đốc bị lỗi

Lượt **lập kế hoạch** của Trưởng nhóm, **lập kế hoạch** và **kiểm tra** của Giám đốc cũng có khối xử lý lỗi riêng (mở lượt đó trong danh sách "Lượt của Trưởng nhóm / Giám đốc"). Phương án: **Chạy lại, làm tiếp phiên cũ**, **Nâng model rồi chạy lại** (chỉ hiện khi còn model mạnh hơn), **Chạy lại từ đầu**; cả ba nhận lời dặn của bạn và cho thêm lượt, thời gian. Chạy lại là **cùng một lượt** được xếp hàng lại (không đẻ thêm lượt); việc lớn hoặc yêu cầu đã kết thúc vì lỗi này sẽ được mở lại và đi tiếp. Lượt **duyệt bài** của Trưởng nhóm không có nút riêng: nếu nó lỗi hai lần thì bài nộp bị đánh dấu lỗi và bạn quyết ở bài nộp đó (ví dụ "Nhận phần đã làm" để Trưởng nhóm duyệt lại).

#### Khi cả yêu cầu bị lỗi hoặc cần xem

Mở một yêu cầu đang ở "Lỗi" hoặc "Cần bạn xem" sẽ thấy khối **Yêu cầu cần bạn xử lý** với chẩn đoán theo nguyên nhân thật:

| Nguyên nhân | Bạn làm được gì |
|---|---|
| Giám đốc lập kế hoạch lỗi, hoặc lập xong mà không giao việc nào | Chạy lại lượt lập kế hoạch (tiếp phiên cũ, nâng model, hoặc từ đầu), kèm lời dặn. |
| Có việc của team lỗi, cần xem hoặc bị dừng | Mở từng việc trong danh sách để cứu (làm tiếp, làm lại, nhận phần đã làm, lập kế hoạch lại...): yêu cầu được mở lại, các việc chờ nó chạy tiếp, ghép lại và chuyển Giám đốc. Hoặc **Bỏ phần lỗi, cho Giám đốc kiểm tra phần đã có**: ghép các việc đã xong, Giám đốc được báo rõ phần thiếu. |
| Việc của team **chờ bạn quyết định** (việc nó phụ thuộc không xong) | Việc phụ thuộc không bị đánh lỗi dây chuyền nữa (nó chưa chạy lượt nào). Với từng việc như vậy có hai nút: **Chạy trên phần đã có** (gốc là phần đã duyệt của các việc nó chờ, còn lại là mã gốc của yêu cầu) hoặc **Hủy**. Cứu được việc gốc thì việc chờ tự chạy tiếp như cũ. |
| Giám đốc kiểm tra mà không kết luận | Chạy lại lượt kiểm tra (như trên). |
| Giám đốc đánh giá chưa đạt | **Vẫn nhận kết quả để duyệt**: chuyển sang chờ bạn duyệt kết quả như bình thường. |
| Ghép kết quả các team bị xung đột | Bình thường Team Kỹ thuật đã tự gỡ (xem trên); tới đây là khi tự chuyển đang tắt hoặc kỹ thuật viên không gỡ được. **Nhờ Kỹ thuật gỡ xung đột**: ghép lại và giao chỗ xung đột cho kỹ thuật viên. Hoặc tự gộp tay các nhánh `company/job…` trong dự án, hoặc dừng yêu cầu. |

Yêu cầu đã **dừng**, **không duyệt** hoặc **hoàn thành** thì không mở lại được.

### Khi nhân viên cần hỏi bạn

Ngoài hỏi Trưởng nhóm và đồng nghiệp, nhân viên có công cụ `ask_owner` để hỏi **chính bạn** một câu, chỉ cho quyết định mà team không quyết thay được (chọn giữa hai hướng đều hợp lý, đổi phạm vi, rủi ro mất dữ liệu), kèm 2 đến 4 phương án. Việc chuyển sang **"Chờ trả lời"** và hiện trong "Cần bạn quyết" (có thông báo đẩy). Mở việc đó: bấm một phương án, hoặc tự viết câu trả lời, hoặc **Để nhân viên tự quyết**; nhân viên được gọi lại cùng câu trả lời. Mỗi việc chỉ hỏi bạn tối đa một lần. Bạn không trả lời thì việc cứ chờ (không tự quyết thay bạn); bạn có thể dừng việc bất cứ lúc nào.

| | |
|---|---|
| ![Bảng kanban](images/06-bang-kanban.png) | ![Báo cáo tuần](images/09-bao-cao-tuan.png) |
| Bảng kanban | Báo cáo tuần (không tốn hạn mức) |
| ![Mẫu và lịch](images/10-mau-va-lich.png) | ![Trên điện thoại](images/11-dien-thoai.png) |
| Mẫu việc và việc định kỳ | Duyệt việc từ điện thoại ([hướng dẫn](#dùng-từ-xa-bằng-điện-thoại-tailscale--pin)) |

## Cách hoạt động

- Mỗi việc chạy trong **worktree và nhánh riêng** (`company/<tên>-task<số>`) đặt ở thư mục anh em `<tên-dự-án>-worktrees/`. Công cụ tự commit khi xong và **không bao giờ push**; việc gộp vào dự án chỉ xảy ra khi bạn bấm **Đưa vào dự án**. Xem kết quả bằng `git diff main company/<tên>-task<số>`.
- Nhân viên chỉ chạy được các lệnh Bash nằm trong `allowed_commands` của hồ sơ dự án. Chưa có hồ sơ thì không chạy được lệnh nào. Ngoài danh sách, hook của công ty duyệt thêm ba thứ hay bị hỏi xin: **xóa file** trong thư mục làm việc (`rm`, chỉ trong thư mục của team hoặc thư mục nháp), **chạy `node <file trong thư mục làm việc>`** (không `-e`), và **lệnh ghép** bằng `&&`, `;`, `|` khi từng phần đều được phép. Lệnh đụng ra ngoài thư mục làm việc hay vào `.git` bị chặn kèm lý do để nhân viên khỏi thử lại tốn lượt.
- Mỗi worktree có **thư mục nháp `.company-tmp/`**: nhân viên ghi file tạm, script thử, kết quả chạy vào đó thoải mái, không bị giới hạn thư mục của team, và không bao giờ được commit (có `.gitignore` tự loại trừ).
- **Chặn cứng thư mục:** nhân viên chỉ sửa được trong thư mục của team khai ở `folders` của `local/project.md` (hook `server/path-guard.mjs`). Không ai đọc hay sửa được `.env`, `.git` hay file ngoài worktree. Hook gọi lệnh `node`, nên `node` phải có trong PATH (`npm run doctor` kiểm tra).

### Cơ chế bên dưới

- **Mỗi việc một worktree và một nhánh git** (`company/<tên>-task<số>`), đặt ở thư mục anh em `<tên-dự-án>-worktrees/`. Công cụ tự commit khi xong. Code bạn đang viết dở không bị đụng tới.
- **Một nhân viên = một tiến trình `claude -p`** với model, mức suy luận, công cụ và skill theo file vai trò trong `teams/`. Việc lỗi giữa chừng được tiếp tục bằng `--resume` (giữ nguyên phiên cũ).
- **Giao tiếp qua MCP của công ty.** Giám đốc, Trưởng nhóm và nhân viên gọi công cụ như `assign_to_member`, `approve`, `reject`, `ask_lead`, `ask_owner`. Máy chủ ép luật (giới hạn tải, số lần hỏi, không chồng lấn phạm vi).
- **Chọn model theo độ khó.** Một lần gọi `haiku` nhỏ đánh giá độ khó rồi chọn model: đơn giản dùng `haiku`, bình thường dùng `sonnet`, khó dùng `opus`. Áp dụng cho mọi bước, kể cả Giám đốc và Trưởng nhóm lập kế hoạch, duyệt bài, trả lời câu hỏi (các bước này thấp nhất là `sonnet`); bảng chọn ở `server/levels.mjs`. Việc hết lượt mà chưa xong tự nâng một bậc, rồi tự làm tiếp một lần; vẫn chưa xong thì phần đã làm được nộp cho Trưởng nhóm quyết thay vì mất. Việc con lỗi không để lại bài được tự giao lại một lần; việc của team chờ việc khác không bị đánh lỗi dây chuyền mà chờ bạn quyết. Bài "báo có file mà nhánh trống" bị đánh lỗi thay vì được duyệt; yêu cầu có nhánh gộp rỗng không duyệt được; việc lớn trong yêu cầu đã đóng đưa riêng vào dự án được. Việc con bị ép nhỏ (khoảng 3 file) và đề bài có sẵn bản đồ file để nhân viên không tốn lượt dò thư mục.
- **Hạn mức:** đọc từ sự kiện `rate_limit_event` của Claude; hết thì lưu việc dở, cả công ty nghỉ, tới giờ hồi thì tự làm tiếp. Công cụ gỡ `ANTHROPIC_API_KEY` khỏi mọi tiến trình con nên không bao giờ tính tiền API.
- **Văn phòng phản ánh dữ liệu thật.** Mô phỏng lấy trạng thái việc qua WebSocket (ai đọc code thì ra thư viện, ai chạy lệnh thì vào phòng server, giấy bay khi giao việc, nộp bài, trả bài).

### Yêu cầu cho cả công ty

1. Bạn giao một **yêu cầu** (nút **Thêm công việc**). **Giám đốc** (agent chỉ đọc) đọc code, chốt **hợp đồng chung** nếu yêu cầu cắt ngang nhiều team (đường dẫn API, dữ liệu vào ra, mã lỗi), rồi giao việc cho các team có trong cấu hình (xem bảng team bên dưới). Việc cần kết quả đã ghép của team khác (test tích hợp, rà soát bảo mật) khai `depends_on` các việc kia; việc thiết kế giao diện làm trước và việc Frontend khai `depends_on` nó.
2. **Điểm dừng 1: bạn duyệt kế hoạch.** Chưa duyệt thì chưa team nào làm gì. Từ chối kèm nhận xét thì Giám đốc lập lại (tối đa 2 lần).
3. Backend và Frontend làm **song song** (mỗi team chạy như "việc lớn" bên dưới). Chất lượng bắt đầu sau, trên **mã đã ghép** của hai team kia.
4. Kết quả của cả ba team được ghép vào `company/epic<số>`. Giám đốc đọc code, chạy lệnh test và báo cáo; có lỗi thì được giao **một đợt làm lại**.
5. **Điểm dừng 2: bạn duyệt kết quả.** Không có gì được push.

Team cần có `teams/management/` (Giám đốc, vai trò `director`) và ít nhất một team có Trưởng nhóm và nhân viên. Hồ sơ dự án nên khai `folders` cho từng team: Trưởng nhóm chỉ giao việc trong thư mục của team mình.

Các team gửi kèm (mỗi team là thư mục trong `teams/`; thân tệp `team.md` là **mô tả phạm vi** mà Giám đốc đọc qua `get_company_overview` để biết khi nào giao việc cho team đó, nên thêm team mới không cần sửa code):

| Team | Người | Làm gì | `folders` gợi ý |
|------|-------|--------|-----------------|
| Backend | Minh (lead), An, Bình, Hương | API, cơ sở dữ liệu, migration | `src/server`, `supabase` |
| Frontend | Lan (lead), Cúc, Dũng, Phong | Giao diện | `src/app`, `src/components` |
| Chất lượng | Phúc (lead), Quân, Giang | Test tích hợp và e2e trên mã đã ghép | `test` |
| DevOps | Khôi (lead), Sơn | Chuẩn bị CI/CD, Dockerfile, cấu hình môi trường dạng **tệp**. **Không triển khai**, không chạm hạ tầng thật | `.github`, `infra`, `Dockerfile` |
| Thiết kế UI/UX | Ngọc (lead), Vy | **Đặc tả** thiết kế (Markdown, token), không viết code giao diện; Frontend làm theo | `design`, `docs/design` |
| Bảo mật | Hải (lead), Trinh | Rà soát code đã ghép và viết báo cáo; **không sửa code chính** | `docs/security` |

Team Bảo mật dùng skill `differential-review` (Trail of Bits, giấy phép CC BY-SA 4.0, chỉ gồm tài liệu Markdown) và `sharp-edges`. Skill đó gợi ý dùng `git log`, `git blame`; hồ sơ dự án mặc định chỉ cho `git status` và `git diff`, nên muốn người rà soát xem được lịch sử git thì thêm `git log` và `git blame` vào `allowed_commands` trong `local/project.md` (chỉ đọc nên an toàn). Ba skill Trail of Bits còn lại trong kế hoạch ban đầu (`static-analysis`, `supply-chain-risk-auditor`, `insecure-defaults`) **không được nạp**: chúng cần CodeQL, Semgrep hoặc Python có mạng mà nhân viên không chạy được (hoặc không có SKILL.md để nạp).

Giao diện còn có **bảng kanban** (lọc theo team, người), **bảng tải team**, **nhật ký hội thoại** giữa các tầng và **văn phòng pixel art**.

### Văn phòng

Văn phòng là hình nền của cả giao diện: kéo chuột để dịch chuyển, cuộn để phóng to, bấm vào một người để xem việc của họ. Cảnh vẽ kiểu pixel art 2D, 16 px = 1 mét (`src/office/pixel.ts`, nhân vật ở `src/office/characters.ts`); giao diện sáng là ban ngày, giao diện tối là ban đêm có đèn. Các chức năng nằm ở dock phía dưới, trạng thái công ty ở thanh menu phía trên, việc cần bạn quyết hiện ở viên thuốc đen giữa thanh menu. Mỗi chức năng mở trong một cửa sổ riêng: kéo bằng thanh tiêu đề, đổi cỡ ở cạnh, ba nút tròn để đóng, thu xuống dock, phóng to; mở nhiều cửa sổ cùng lúc được và vị trí được nhớ lại. Sơ đồ là **một tầng văn phòng đủ chức năng**: **dải sau** là các phòng kính có cửa mở ra lối đi (Chủ, Phòng Giám đốc có bảng trắng, hai phòng họp, Thư viện, Phòng server, phòng Hồ sơ); **giữa** là không gian làm việc mở, mỗi team một khu thảm màu riêng, bàn xếp thành **cụm bốn bàn đối mặt nhau** (hàng bắc quay mặt về phía camera, hàng nam quay lưng), có bàn trống ở chỗ chưa có người, tấm ngăn thấp giữa hai hàng và góc họp có bảng trắng đứng, bàn tròn, cây xanh; **dải trước** là WC, pantry (quầy cà phê, tủ lạnh, bình nước), khu nghỉ có sofa, và sảnh lễ tân có cửa vào. Người đi bộ đi trên mạng lối đi (hai lối ngang và các lối dọc): từ chỗ ngồi đi ngược về phía lưng ghế ra lối đi, từ phòng đi qua cửa; không ai đi xuyên tường hay đụng bàn ghế. Sơ đồ lấy từ cấu hình team (`teams/`), nên thêm người hoặc thêm team thì khu tự co giãn. Vương miện vàng là Trưởng nhóm.

Văn phòng phản ánh công việc thật, không cần mở bảng việc:

| Điều xảy ra | Cảnh trong văn phòng |
|-------------|----------------------|
| Bạn giao yêu cầu / việc lớn / việc lẻ | Tờ giấy bay từ bàn Chủ tới Giám đốc, Trưởng nhóm hoặc nhân viên |
| Giám đốc giao việc cho team, Trưởng nhóm chia việc | Giấy bay từ Giám đốc tới Trưởng nhóm, từ Trưởng nhóm tới từng nhân viên |
| Giám đốc lập kế hoạch | Giám đốc ra bảng trắng, các phần việc theo màu team hiện dần |
| Nhân viên đọc code (Read, Grep, Glob) | Đi ra thư viện, bóng nói "Đọc app.ts" |
| Nhân viên chạy lệnh (Bash) | Vào phòng server, bóng nói "Chạy npm test" |
| Nhân viên sửa file | Ngồi gõ phím, bóng nói "Sửa login.ts" |
| Hàng chờ của một người | Chồng giấy trên bàn cao dần theo số việc đang chờ |
| Người chạm trần tải (1 làm + 2 chờ) | Đèn cam nhấp nháy, toát mồ hôi |
| Nộp bài, bị trả lại | Giấy xanh bay tới bàn Trưởng nhóm; giấy đỏ bay ngược về nhân viên |
| Nhân viên hỏi Trưởng nhóm hoặc đồng nghiệp | Giấy vàng bay tới người được hỏi; trả lời xong thì giấy tím bay lại. Người hỏi giơ tay chờ, người trả lời đứng đọc code |
| Việc vừa lỗi | Đèn đỏ, nhân viên gãi đầu, bóng nói "Việc bị lỗi" (tắt sau 15 phút hoặc khi nhận việc mới) |
| Kế hoạch hoặc kết quả chờ bạn duyệt, việc cần bạn xử lý | Giám đốc (hoặc Trưởng nhóm) giơ tay, đèn vàng nhấp nháy, đèn trên bàn Chủ nhấp nháy |
| Việc, việc lớn, yêu cầu xong | Giấy xanh lá bay vào tủ ở phòng Hồ sơ, tóe vài đốm sáng |
| Hết hạn mức | Cả công ty ra khu nghỉ; bảng hiệu đếm ngược tới lúc hạn mức hồi, hết giờ thì mọi người về bàn |
| **Không có việc gì** | Nhân viên không ngồi yên: tại bàn thì vươn vai, nhấp cà phê, nhìn quanh; lúc thì đi pha cà phê ở pantry, họp đứng ở phòng họp, ngắm cửa sổ, vào WC, đọc sách ở thư viện, ra khu nghỉ. Không quá 40% số người ra ngoài cùng lúc; có việc được giao là bỏ dở và về bàn ngay |

Đèn trên bàn: xanh lá đang làm, xanh dương chờ Trưởng nhóm duyệt bài, cam có việc đang chờ, cam nhấp nháy quá tải, đỏ vừa lỗi, vàng nhấp nháy chờ bạn quyết, xám rảnh.

**Thông báo:** khi có thứ chờ chính bạn, tiêu đề tab hiện "(2) Cần bạn quyết · My Company" và có một tiếng chuông nhẹ cho việc *mới* (không rung chuông cho thứ đã chờ sẵn lúc bạn mở trang). Nút "Chuông" ở góc trên bật hoặc tắt tiếng, lựa chọn được nhớ trong trình duyệt. Hệ điều hành bật "giảm chuyển động" thì nhân vật dịch chuyển tức thì, giấy không bay, đèn không nhấp nháy.

**Khu nhà ở:** quanh công ty là một khu phố có đường ngang dọc, vỉa hè, ngã tư với đèn giao thông, xe cộ, công viên và nhà của từng nhân viên. Xe dừng đèn đỏ, người đi bộ chờ đèn rồi mới qua ở vạch; bãi đậu xe có xe ra vào. Bấm **Khu nhà ở** ở góc dưới để nhìn cả xóm, bấm vào một nhà để lại gần. **Đóng mái / Mở mái** đổi cách nhìn mọi nhà cùng lúc. Người rảnh thỉnh thoảng đi bộ về nhà; giao diện tối thì phần lớn về ngủ, nấu ăn, chơi. Có việc là quay lại công ty ngay, việc không phải chờ họ đi bộ.

### Việc ngoài web và app

Bốn team làm ra file bạn mở được ngay, giao việc như bình thường (Giám đốc tự chọn team):

| Team | Làm gì | File nhận được | Thư mục mặc định |
|---|---|---|---|
| Tài liệu | Bài luận, báo cáo, slide, bảng tính | .docx, .pptx, .xlsx, .pdf | `tai-lieu` |
| Nghiên cứu | Tìm hiểu có ghi nguồn, tính số liệu từ Excel hoặc CSV, biểu đồ | .docx, .pdf, .xlsx, .png | `nghien-cuu` |
| Marketing | Bài đăng, kịch bản, lịch đăng | .md, .docx, .xlsx | `noi-dung` |
| Hình ảnh | Poster, logo, ảnh bìa, video ngắn không tiếng | .png, .pdf, .svg, .mp4 | `hinh-anh` |

- **Kho tài liệu**: thư mục `Documents/Kho tai lieu My Company`, tạo bằng một nút trong cửa sổ **Dự án**, để file không lẫn vào code.
- **File kết quả** hiện ngay trong việc đã xong: xem ảnh, phát video, tải về mà chưa cần đưa vào dự án.
- Nhân viên không chạy phần mềm nào: họ viết nội dung, công ty tự đổi ra file bằng Edge hoặc Chrome chạy ngầm. File nguồn nằm trong thư mục `nguon` để sửa tiếp được.
- Ảnh và video do nhân viên vẽ bằng mã (chữ, hình khối, chuyển động), không phải ảnh chụp hay ảnh do AI tạo.
- Số liệu được tính bằng câu lệnh trên file bạn gửi, không cộng nhẩm. Nguồn trên mạng vẫn có thể sai, chỗ quan trọng thì bạn mở link kiểm lại.
- Muốn đổi thư mục của một team thì khai `folders` trong hồ sơ dự án.

### Việc lớn cho một team

1. Giám đốc giao một **việc lớn** cho team (hoặc việc định kỳ dùng mẫu của team đó). **Trưởng nhóm** (agent chỉ đọc) đọc code, xem tải của từng người rồi chia thành các việc con bằng công cụ `assign_to_member`.
2. Các nhân viên làm **song song**, mỗi người một nhánh riêng. Mỗi người tối đa 1 việc đang làm và 2 việc chờ; việc con phải khai `files` và không được chồng lấn nhau.
3. Mỗi bài nộp được Trưởng nhóm **duyệt** (`approve`) hoặc **trả lại** (`reject` kèm nhận xét; nhân viên làm tiếp đúng phiên cũ). Tối đa 2 lần trả; quá thì việc con bị đánh dấu chưa đạt.
4. Khi mọi việc con xong, các nhánh đã duyệt được **gộp** vào `company/job<số>`. Có xung đột hoặc việc con chưa đạt thì việc lớn ở trạng thái "Cần bạn xem". Không có gì được push.

### Thi đấu skill (so sánh hai bộ skill)

Muốn biết bộ skill nào cho giao diện đẹp và dễ dùng hơn, hãy để hai người làm **cùng một việc** với hai bộ skill khác nhau rồi tự chọn. Giao từ trên xuống như mọi việc khác:

1. Cửa sổ Thêm công việc không còn form này; chỉ mở thi đấu được qua API `POST /api/jobs`. Bật **Thi đấu skill** và điền hai bộ skill (mặc định A = `impeccable` + `ui-ux-pro-max`, B = `design-taste-frontend` + `ui-ux-pro-max`). Skill phải đã được duyệt trong `skills.lock`.
2. Trưởng nhóm đọc code, chọn **hai** người còn chỗ và viết **một** đề bài bằng công cụ `assign_contest`. Công cụ này được miễn luật "không chồng lấn phạm vi" vì mỗi người làm trên nhánh riêng và chỉ một nhánh được gộp. Hệ thống tự gán ngẫu nhiên bộ skill cho từng người và cố định cùng một mức độ khó cho cả hai.
3. Khi cả hai nộp, hệ thống (không phải nhân viên) chạy lệnh `preview` trong thư mục từng nhánh và chụp ảnh bằng Edge/Chrome không giao diện. Không có bước duyệt riêng từng bài.
4. Trưởng nhóm hiện **Chờ bạn quyết**. **Bấm vào nhân vật Trưởng nhóm** để mở cửa sổ so sánh: hai ảnh (ẩn danh, thứ tự ngẫu nhiên, bấm để phóng to) và nút chọn. Chọn xong mới hiện tên người, bộ skill và báo cáo; nhánh được chọn đi vào **Đưa vào dự án** như mọi việc lớn, nhánh còn lại vẫn nằm trong nhánh riêng của nó.
5. Bộ skill thắng được hiện ra để bạn tự sửa `skills:` trong `teams/frontend/frontend-dev.md` nếu muốn (hệ thống không tự đổi).

Để có ảnh, khai trong `local/project.md` cách chạy bản xem thử (`{port}` được thay bằng một cổng trống; tối đa 3 trang):

```yaml
preview:
  command: npm run dev -- --port {port}
  url: http://localhost:{port}
  pages: [/, /login]
  wait_seconds: 90
```

Không khai `preview` hoặc không có Edge/Chrome (đặt `COMPANY_BROWSER` nếu cài chỗ lạ) thì cuộc thi vẫn chạy, chỉ không có ảnh và cửa sổ ghi rõ lý do. Lưu ý: mỗi cuộc thi tốn 3 lượt chạy trong hạn mức (kế hoạch của Trưởng nhóm và hai nhân viên, chụp ảnh thì không tốn); một lần thi chỉ là một mẫu nên chưa phải kết luận chắc chắn; `ui-ux-pro-max` cần chạy script Python mà nhân viên chưa được phép chạy nên thực tế gần như không có tác dụng ở cả hai bên.

### Nhân viên hỏi nhau

Nhân viên đang làm việc có bốn công cụ hỏi (qua MCP của công ty): `ask_lead` (hỏi Trưởng nhóm), `ask_colleague` (hỏi một đồng nghiệp cùng team), `call_meeting` (hỏi cùng một câu cho Trưởng nhóm và tối đa 2 đồng nghiệp, mỗi người trả lời riêng) và `ask_owner` (hỏi chính bạn, xem [Khi nhân viên cần hỏi bạn](#khi-nhân-viên-cần-hỏi-bạn)). Lời nhắc dặn chỉ hỏi khi **vướng thật** (đề bài mâu thuẫn, không đoán được từ code), không hỏi để xin duyệt hay thăm dò.
- **Không chờ trong tiến trình**: `claude -p` không chờ được, nên sau khi hỏi nhân viên kết thúc lượt của mình. Việc chuyển sang trạng thái **"Chờ trả lời"** (chưa nộp bài, chưa commit, vẫn tính vào tải của người đó). Mỗi người được hỏi nhận một lượt **trả lời** ngắn: chỉ đọc code (Read, Grep, Glob) trong thư mục làm việc của người hỏi, không công cụ MCP, không Bash, tối đa 8 lượt và 5 phút. Lượt trả lời không phải chờ người được hỏi xong việc dài của họ. Có đủ câu trả lời thì nhân viên được gọi lại bằng `--resume` kèm các câu trả lời.
- **Không ai bị kẹt**: người trả lời lỗi, treo quá 5 phút, bị dừng hay trả lời rỗng thì câu hỏi tính là "không trả lời được" và người hỏi tự quyết theo tiêu chí, ghi giả định vào "Điều còn dang dở". Dừng việc đang chờ thì mọi câu hỏi mở bị hủy và lượt trả lời dừng theo. Máy chủ khởi động lại giữa chừng thì tự khớp lại câu hỏi với các lượt trả lời đã kết thúc.
- **Giới hạn do máy chủ ép**: 2 lần hỏi mỗi việc (một cuộc họp tính một lần), 600 ký tự mỗi câu, chỉ hỏi người cùng team, không tự hỏi mình, khóa bí mật trong câu hỏi bị che. Mã thông báo của nhân viên chỉ gọi được ba công cụ hỏi, hết hiệu lực khi lượt chạy kết thúc.
- Câu hỏi và trả lời hiện trong nhật ký hội thoại và trong lịch sử của việc; báo cáo tuần đếm lượt trả lời riêng, không lẫn vào lượt của Trưởng nhóm.

Hồ sơ dự án có thể khai `worktree_links: [node_modules]` để nối thư mục phụ thuộc của dự án vào mỗi worktree (mặc định là `node_modules`, không bị commit; trong đó chỉ đọc được, không sửa được), và `worktree_copies: [AGENTS.md]` để chép file bị gitignore mà nhân viên cần đọc vào worktree (không commit, không chép `.env*`).
- **Độ khó tự động:** mặc định hệ thống tự đánh giá độ khó của việc (một lần gọi `haiku` nhỏ) rồi chọn model: Đơn giản dùng `haiku`, Bình thường theo vai trò (`sonnet`), Khó dùng `opus`. Giám đốc và Trưởng nhóm lập kế hoạch cũng được đánh giá như vậy (thấp nhất là `sonnet`); duyệt bài, kiểm tra kết quả và trả lời câu hỏi theo độ khó của việc gốc. Bảng chọn ở `server/levels.mjs`. Việc hết số lượt mà chưa xong thì tự nâng một bậc và làm tiếp. Bạn có thể ép một mức khi giao việc. Không có model `fable`.
- Tối đa 6 agent chạy cùng lúc (`COMPANY_MAX_CONCURRENT`), mỗi nhân viên một việc một lúc.
- **Hết hạn mức:** việc đang dở được lưu, cả công ty nghỉ đến giờ hạn mức hồi (đọc từ sự kiện `rate_limit_event`), rồi tự làm tiếp bằng `--resume`. Không dùng API.
- Máy chủ chỉ nghe ở `127.0.0.1` và từ chối yêu cầu có `Host` hoặc `Origin` lạ.

### Mẫu việc và việc định kỳ

Tab **"Mẫu & lịch"** và ô **"Dùng mẫu có sẵn"** trong các form giao việc.
- **Mẫu việc** là tệp `templates/<id>.md` (frontmatter: `name`, `kind: epic|job`, `team` cho job, `fields` là các ô cần điền, `title`, `acceptance`; thân tệp là nội dung giao việc, có chỗ điền `{{khóa}}`). Có sẵn bốn mẫu: Sửa lỗi, Viết tính năng, Viết báo cáo hoặc tài liệu, Kiểm tra build và test. Mẫu riêng của bạn đặt trong `local/templates/` (cùng tên thì ghi đè mẫu gốc; mẫu hỏng bị bỏ qua và báo lỗi, không làm hỏng mẫu khác). Giá trị bạn nhập không bao giờ bị diễn giải lại như mẫu.
- **Việc định kỳ**: chọn mẫu, giờ chạy (giờ máy), các thứ trong tuần, tối đa mấy lần mỗi ngày. **Lịch tạo ra luôn tắt**, bạn bật tay. Khi bật, đến giờ công ty tự giao việc và việc đó tốn hạn mức dù bạn không có mặt, nên có các chốt: mỗi lịch chỉ có **một lần chạy đang mở** (lần trước chưa xong hoặc đang chờ bạn xem thì không giao thêm), **bỏ qua khi công ty đang tạm dừng** (hết hạn mức hoặc bạn bấm nhường chỗ), **trần số lần mỗi ngày** (mặc định 2), lỡ giờ vì máy tắt thì **chạy bù một lần** nếu còn trong 3 giờ (quá thì bỏ lượt, không bù dồn), giao lỗi thì ghi lại và thử lại sau 10 phút. Mẫu kiểu việc lớn giao thẳng cho team; mẫu kiểu yêu cầu vẫn dừng ở bước chờ bạn duyệt kế hoạch. Máy chủ phải đang chạy thì lịch mới chạy.

### Báo cáo tuần

Tab **"Báo cáo"** (và `GET /api/report?week=2026-W45`, thêm `&format=md` để tải Markdown). Tuần theo chuẩn ISO (thứ Hai đến Chủ nhật, giờ máy); việc tính vào tuần chứa lúc nó kết thúc. Báo cáo chỉ đọc dữ liệu đã có nên không tốn hạn mức: số việc xong, bị trả bài, lỗi, thời gian chạy, token, theo từng team và từng người (xếp hạng "ai làm nhiều nhất" chỉ tính việc làm của nhân viên; lượt lập kế hoạch và duyệt bài của Trưởng nhóm, Giám đốc đếm riêng), so với tuần trước, cùng mức dùng hạn mức. "Giá API ước tính" chỉ để so sánh giữa các team, bạn dùng gói đăng ký nên không bị tính khoản đó. Mức dùng hạn mức được ghi từ khi có chức năng này (mỗi 10 phút một mẫu, và luôn ghi lúc chạm trần hoặc hết chặn), nên các tuần trước đó hiện "chưa có dữ liệu hạn mức".

### Xem thử, hoàn tác, gửi ảnh, hẹn giờ, việc nhỏ

- **Xem thử** (ở yêu cầu đang chờ duyệt kết quả, và ở mọi việc đã xong): chạy trang web từ nhánh của việc đó trong một thư mục riêng, mỗi lúc một bản, tự tắt sau một giờ. Mặc định không có khóa bí mật của dự án; đánh dấu ô "Dùng dữ liệu thật" thì các file `.env` được truyền cho chương trình chạy trang (không chép ra đâu), và thao tác trên trang có thể sửa dữ liệu thật. Từ điện thoại, bản xem thử đi qua cổng HTTPS riêng 8443 của Tailscale (cổng nội bộ 4312, đổi bằng `COMPANY_PREVIEW_PORT`) và chỉ mở được bằng link có mã dùng cho đúng bản đó.
- **Hoàn tác**: gỡ một lần "Đưa vào dự án" bằng `git revert`, giữ nguyên những gì bạn làm sau đó. File đã được sửa chồng lên thì từ chối và dự án giữ nguyên. Bấm "Đưa lại vào dự án" để lấy lại. Phần đã push thì có nút push bản hoàn tác.
- **Gửi ảnh**: tối đa 5 ảnh, thu nhỏ ngay trên máy bạn, lưu ở `data/anh-chu`. Giám đốc, Trưởng nhóm và nhân viên của đúng việc đó đọc được.
- **Ước tính hạn mức**: lấy từ lịch sử của chính công ty (các mẫu hạn mức và chi phí những việc trước). Chưa đủ lịch sử thì không hiện số.
- **Hẹn giờ**: chọn lúc giao việc, hoặc lúc duyệt kế hoạch. Hẹn từ lúc giao thì Giám đốc lập kế hoạch ngay và công ty tự bắt đầu vào giờ đó, không chờ duyệt. Máy phải bật; lỡ giờ thì chạy khi mở lại app.
- **Việc nhỏ, làm nhanh**: AI chọn một nhân viên hợp việc rồi giao thẳng, không có kế hoạch và lượt duyệt. Việc trông lớn thì công ty hỏi lại bạn.

### Sửa thêm, chỉ hỏi, ý tưởng, gửi file

- **Sửa thêm** ("Chưa ưng chỗ nào?" ở cuối một kết quả): một nhân viên làm ở nhánh tách từ nhánh của kết quả đó; xong thì nhánh gốc được đẩy tới bản mới, nên Xem thử và Đưa vào dự án của việc gốc tự có phần vừa sửa. Mỗi lúc một lần sửa thêm. Kết quả đang bị hoàn tác thì phải đưa lại trước.
- **Chỉ hỏi**: Giám đốc đọc code rồi trả lời, chỉ có quyền đọc, không tạo nhánh.
- **Ý tưởng**: danh sách việc để dành của từng dự án, chưa tốn hạn mức. Bấm **Giao** thì lời ý tưởng được chép sang ô giao việc.
- **Ghi chú**: sổ tay riêng của bạn, chung cho mọi dự án, tự lưu khi viết. Nhân viên không đọc được; bôi đen một đoạn rồi bấm **Giao việc** thì chỉ đoạn đó thành yêu cầu. Xóa nhầm thì bấm **Lấy lại**. Ghi chú không được mã hóa và nằm trong bản sao lưu hằng ngày, nên đừng ghi mật khẩu.
- **Gmail**: xem hộp thư đến, tìm (dùng được `from:`, `has:attachment`...), đọc thư, giao một thư hoặc đoạn đang bôi đen thành việc. Chỉ xin quyền `gmail.readonly` nên không gửi, xóa hay đánh dấu đã đọc được. Thư hiện bằng chữ thường, không tải ảnh; xem ảnh và file đính kèm bằng **Mở trong Gmail**.
  - Nối lần đầu làm trên máy tính, theo các bước trong cửa sổ Gmail: tự tạo dự án Google Cloud, bật Gmail API, tạo client loại Desktop app, tải JSON, đăng nhập. Để dự án ở chế độ Testing thì mỗi 7 ngày Google bắt đăng nhập lại một lần.
  - Khóa nằm trong `data/gmail.json`, không trả ra giao diện và không vào bản sao lưu. Bấm **Ngắt** thì app báo Google thu hồi quyền rồi xóa file.
  - Công cụ của nhân viên không mở được Gmail, ghi chú hay các khóa này. Nhưng chương trình do nhân viên viết, khi chạy test trên máy bạn, có quyền như mọi chương trình khác của bạn; đó là lý do bài luôn qua Trưởng nhóm duyệt.
- **Gửi file**: tối đa 5 file, mỗi file 8 MB: PDF, Word (.docx), Excel (.xlsx), txt, md, csv, json. Word và Excel được đổi ra chữ ngay trên máy bạn; hình trong file Word không đọc được.

### Ảnh trước và sau, tự khám web

Cả hai chạy ngầm bằng Edge hoặc Chrome trên máy bạn, không gọi AI. Chúng mở trang ở bản tạm, không có file `.env`, nên trang cần dữ liệu thật có thể không mở được (ảnh trước và sau có nút chụp với dữ liệu thật).

- **Ảnh trước và sau** tự chụp khi một yêu cầu hoặc việc lẻ xong mà có đổi giao diện; so tối đa 6 trang, giữ 4 trang có khác, lưu ở `data/anh-so-sanh`.
- **Khám web** đi tối đa 25 trang, mỗi tuần một lần lúc không ai làm việc, hoặc bấm **Khám web** trong Ý tưởng. Ý bạn đã xóa thì hai tháng sau mới nhắc lại nếu vẫn còn.

### Đưa web lên mạng

Chọn nơi đặt web một lần trên máy tính (menu **Dự án → Đưa web lên mạng**). Công ty chạy đúng lệnh bạn đã chọn, trong thư mục dự án, với bản đang có ở đó kể cả phần chưa commit, và chỉ khi bạn bấm. Điện thoại bấm được nhưng không đổi được lệnh. Nhân viên không có đường nào chạm tới nút này.

### Telegram

Bot là của riêng bạn, tạo ở @BotFather. Mã bot nằm trong `data/telegram.json`, không hiện lại trên giao diện và không nằm trong bản sao lưu. Bot chỉ nghe cuộc trò chuyện riêng đã nhắn đúng mã ghép (dùng 15 phút, sai 5 lần thì hủy). Tin nhắn đi qua máy chủ của Telegram, nên đừng gửi mật khẩu qua đó. Máy tính tắt thì tin chờ, mở lại là xử lý.

### Nhớ ý bạn, chừa hạn mức, sao lưu

- **Nhớ ý bạn** (Cài đặt): tối đa 40 điều, đưa vào lời dặn của mọi vai ở mọi dự án. Khi bạn chê hoặc dặn sửa, công ty hỏi Haiku xem đó có phải sở thích lâu dài không rồi mới nhớ; tắt được, và quên được từng điều.
- **Chừa hạn mức**: tới mức bạn đặt thì không nhận việc mới bằng Claude tới khi khung đó hồi. Số đo gồm cả phần bạn tự dùng, và chỉ cập nhật khi nhân viên chạy.
- **Mức dùng**: Claude được hỏi thẳng bằng lệnh `/usage` (không tốn hạn mức) mỗi phút khi cửa sổ Mức dùng đang mở, mỗi 5 phút cho con số ở thanh bên; tính cả lúc bạn tự dùng Claude. Codex cũng mỗi phút, Antigravity mỗi 5 phút, chỉ khi cửa sổ Mức dùng đang mở ở AI đó. Có khung 5 giờ hay chỉ khung tuần là tùy gói. Cần Claude Code đủ mới; bản cũ không trả số thì app dùng số đo lúc nhân viên làm việc gần nhất.
- **Sao lưu**: mỗi ngày một bản, giữ 7 bản, mặc định ở `My Company sao luu` trong thư mục tài khoản Windows. Gồm cơ sở dữ liệu của mọi dự án, thư mục `local` và cài đặt; không gồm PIN, mã Telegram và code. Khôi phục: tắt công ty rồi chép `data` và `local` trong bản sao đè lên thư mục công ty.

### Nhiều dự án cùng chạy

Mở dự án khác lúc đang có việc thì dự án cũ lùi ra sau và làm tiếp; hết việc và không còn gì chờ bạn duyệt thì tự đóng. Tối đa 5 dự án ở phía sau. Tất cả dùng chung trần số người làm cùng lúc và hạn mức; **Dừng hết** và **Tạm dừng** có tác dụng với mọi dự án.

### Cấp của nhân viên, văn phòng theo mùa

Cấp tính từ việc đã xong ở mọi dự án: bài đạt ngay lần đầu 2 điểm (việc khó 3), bài từng bị trả lại 1 điểm, lượt của Trưởng nhóm và Giám đốc 1 điểm. Chỉ để vui, không ảnh hưởng việc giao cho ai. Trang trí theo mùa đổi ở menu **Hiển thị**.

### Dùng từ xa bằng điện thoại (Tailscale + PIN)

Mặc định công ty chỉ nghe ở `127.0.0.1` nên chỉ trình duyệt trên chính máy này vào được. Muốn duyệt kế hoạch hoặc xem tiến độ từ điện thoại, dùng **Tailscale** (mạng riêng, HTTPS có sẵn). Từ xa có thể duyệt việc rồi chạy mã trên máy bạn, nên có hai lớp chắn: chỉ thiết bị trong mạng Tailscale của bạn tới được, và phải nhập **PIN**.

Máy chủ mở **hai cổng riêng**: cổng chính (4310) chỉ cho trình duyệt trên máy này và không cần PIN; cổng từ xa (4311) luôn đòi PIN. Tailscale **phải trỏ vào cổng từ xa**, không phải cổng chính.

**Cách nhanh (Windows):** cài Tailscale trên điện thoại, rồi trên máy tính bấm đúp **`Cai-dien-thoai.cmd`**. File này cài Tailscale, hỏi bạn đặt PIN, mở đường vào, khởi động lại công ty và in ra địa chỉ để mở trên điện thoại. Muốn thôi: `tailscale serve reset` và `npm run pin -- clear`.

Làm tay, một lần:

1. Cài Tailscale trên máy tính và điện thoại, đăng nhập cùng một tài khoản. Trong trang quản trị Tailscale bật **MagicDNS** và **HTTPS Certificates**.
2. Đặt PIN (nhập hai lần, không hiện ra màn hình): `npm run pin -- set`. Ít nhất 6 ký tự, nên dùng 8 chữ số trở lên; PIN quá yếu (123456, 000000...) bị từ chối. Đổi PIN hoặc `npm run pin -- clear` sẽ đăng xuất mọi thiết bị.
3. Cho biết tên máy của bạn trong Tailscale (dạng `ten-may.tailnet-xxxx.ts.net`, xem trong ứng dụng Tailscale) rồi chạy: `COMPANY_PUBLIC_HOST=ten-may.tailnet-xxxx.ts.net npm run start` (Windows PowerShell: `$env:COMPANY_PUBLIC_HOST='...'; npm run start`). Dòng "Từ xa: https://..." hiện ra là cổng từ xa đã bật.
4. Chạy `tailscale serve --bg 4311` (số này là cổng từ xa, đổi bằng `COMPANY_REMOTE_PORT`). **Không dùng `tailscale funnel`**: funnel mở ra cả Internet, còn PIN chỉ nên là lớp thứ hai.
5. Trên điện thoại mở `https://ten-may.tailnet-xxxx.ts.net`, nhập PIN. Muốn dùng như ứng dụng: menu trình duyệt, "Thêm vào màn hình chính".

`npm run doctor` kiểm tra việc này. Những điều cần biết:
- Nhập sai PIN 5 lần trong 15 phút thì **khóa 15 phút** (lần khóa kế tiếp gấp đôi, tối đa 24 giờ), đang khóa thì PIN đúng cũng bị từ chối. Khóa tính chung cho mọi người vì qua Tailscale mọi yêu cầu đều tới từ cùng một địa chỉ; hệ quả là ai đó trong mạng của bạn cố tình nhập sai cũng khiến bạn không vào được từ xa, nhưng bạn vẫn vào bình thường bằng cổng chính trên máy tính.
- Phiên đăng nhập 30 ngày (cookie `HttpOnly`, `Secure`, `SameSite=Strict`); trong cơ sở dữ liệu chỉ lưu băm của mã phiên. Có nút **Đăng xuất** ở đầu trang. PIN chỉ lưu dạng băm scrypt có muối trong `data/auth.json`.
- Cổng từ xa không phục vụ `/api/agent/*` (cầu nối của Trưởng nhóm), không có WebSocket, và chưa đăng nhập thì chỉ thấy trang nhập PIN (không tải được mã giao diện).
- Cổng chính từ chối yêu cầu có tiêu đề proxy (`X-Forwarded-*`...) để nếu lỡ trỏ nhầm Tailscale vào cổng chính thì vẫn không lọt vào được. Đừng dựa vào đó: trỏ đúng cổng từ xa.
- Chỉ dùng `https://` (cookie `__Host-` bị trình duyệt bỏ qua trên `http`).

### Thông báo khi có việc chờ bạn

Nút **"Thông báo"** ở đầu trang (mỗi thiết bị bật riêng). Máy chủ báo khi có việc *mới chuyển sang* chờ chính bạn: duyệt kế hoạch, duyệt kết quả, việc cần xem (xung đột, vượt giới hạn), việc bị lỗi, nhân viên đang hỏi bạn, và khi hạn mức đã hồi. Cùng quy tắc với khối "Cần bạn quyết"; một yêu cầu chỉ báo một lần mỗi lần chờ (bị trả lại rồi lập lại kế hoạch thì báo lại), mở lại trang hay khởi động lại máy chủ không báo lại việc đã chờ sẵn.

- **Bật** (cần cho phép thông báo trong trình duyệt): nếu trình duyệt hỗ trợ và địa chỉ là HTTPS hoặc `localhost` thì đăng ký **thông báo đẩy**, nhận được cả khi đã đóng trang. Không thì chuyển sang chế độ "khi mở trang" (báo khi bạn đang ở tab khác).
- **Gửi thử** (hiện khi đang ở chế độ đẩy): gửi một thông báo ngay để biết thiết bị nhận được chưa. Trên điện thoại hãy bấm cái này sau khi bật.
- **iPhone**: Safari chỉ cho thông báo đẩy khi đã "Thêm vào Màn hình chính" và mở từ biểu tượng đó (iOS 16.4 trở lên).
- Đăng ký đẩy của thiết bị vào qua cổng từ xa gắn với phiên đăng nhập: đăng xuất, hết hạn hoặc đổi PIN thì thiết bị đó **thôi nhận** ngay; đăng nhập lại và mở trang là tự đăng ký lại. Thiết bị trên máy chính không phụ thuộc phiên.
- Nội dung chỉ gồm tiêu đề ngắn (đã che bí mật) và được mã hóa đầu-cuối nên Google/Apple/Mozilla không đọc được. Máy chủ chỉ gửi tới các dịch vụ đẩy đã biết (FCM, Mozilla, Windows, Apple); dịch vụ khác thêm bằng `COMPANY_PUSH_HOSTS` (hiếm khi cần). Khóa VAPID tự tạo ở `data/vapid.json`; xóa tệp này thì mọi thiết bị phải bật lại.
- Giới hạn: tối đa 20 thiết bị, tối đa 20 thông báo mỗi 10 phút.

## Đặt my-company ở đâu

Có hai cách đặt, và chúng khác nhau ở chỗ công cụ của dự án (typecheck, lint, test) có "nhìn thấy" my-company hay không.

| Cách đặt | Ví dụ | Ghi chú |
|---|---|---|
| Ngang hàng với dự án (khuyến nghị cho dự án có tsconfig `include: ["**/*.ts"]`) | `D:\my-company`, rồi bấm **Thêm thư mục** trên giao diện để chọn `D:\du-an` | Dự án không biết có my-company, không gì bị quét nhầm. Chưa chọn thì công ty vẫn mở nhưng chưa nhận việc |
| Lồng trong dự án, tên có dấu chấm | `<dự án>\.my-company` | `tsc` bỏ qua thư mục ẩn khi gặp `**`; `eslint`/test thì tùy cấu hình |
| Lồng trong dự án, tên không có dấu chấm | `<dự án>\my-company` | Dễ bị quét nhầm: phải thêm `my-company` vào exclude/ignore của dự án |

Khi bị quét nhầm, `npx tsc --noEmit` của dự án chủ đỏ cả trăm lỗi (đã gặp ~220 lỗi trên một dự án Next.js), toàn bộ nằm trong my-company, trong khi `tsc` chạy ngay trong thư mục my-company thì sạch. Nguyên nhân:

1. Alias `@/*` trỏ `./src/*` được tính từ tsconfig đang dùng, nên `@/lib/types` rơi vào `<dự án>/src/lib/types` (không có). Đây là nguyên nhân chính; các lỗi `implicit any` đi kèm chỉ là hệ quả.
2. tsconfig của dự án chủ không loại `data/`, mà `data/runs/<N>/` từng chứa một bản chép gói skill với file `.ts` ví dụ có import hỏng (nay được dọn sau mỗi lần chạy, xem dưới).
3. Hai bên bật `allowImportingTsExtensions` khác nhau.
4. my-company là repo git riêng bị giấu bằng `.git/info/exclude`, nên CI của dự án chủ (clone sạch) vẫn xanh còn máy dev thì đỏ, dễ bị hiểu nhầm là dự án hỏng.

Cách xử lý:

- `npm run init` và `npm run doctor` tìm `tsconfig.json`, `eslint.config.*`/`.eslintrc*`, `jest|vitest.config.*` ở các thư mục cha. Với tsconfig, công cụ đọc `include`/`exclude` (kể cả qua `extends` tương đối) rồi nói chắc chắn có quét nhầm hay không và in đúng dòng cần thêm. Với eslint và test runner chỉ đoán (file cấu hình không nhắc tên thư mục my-company), và ghi rõ là chưa kiểm chứng. Công cụ **chỉ đọc**, không sửa file của dự án chủ.
- Kiểm tay: `npx tsc --noEmit` ở dự án chủ, mọi dòng lỗi bắt đầu bằng `my-company/` là bị quét nhầm.
- `data/runs/<N>/plugin` (bản chép gói skill, mỗi run một bản, từng chiếm ~14 MB sau 64 run) bị xóa khi run kết thúc và khi máy chủ khởi động. Lần chạy sau tự dựng lại từ thư viện skill đã duyệt, nên không mất gì. Các file khác của run (`system.md`, `settings.json`, `mcp.json`) giữ nguyên.

## Cấu hình

| Nơi | Nội dung |
|-----|----------|
| `teams/<team>/team.md` | Trưởng nhóm, thành viên, giới hạn (tải mỗi người, số lần trả bài, số việc con tối đa) |
| `teams/<team>/<vai-trò>.md` | Model, mức suy luận, công cụ, skill, quy tắc theo công nghệ, chỉ dẫn. Trưởng nhóm có thêm `review_model` (duyệt bài nhẹ hơn lập kế hoạch) |
| `local/project.md` | Hồ sơ dự án (không commit) |
| `local/teams/` | Đè đội hình theo từng dự án (không commit) |
| `skills/library/` + `skills.lock` | Skill đã duyệt, kèm mã băm để phát hiện bị sửa |

Biến môi trường: `OFFICE_PORT` (4310), `COMPANY_PUBLIC_HOST` (tên máy Tailscale, bật cổng từ xa), `COMPANY_REMOTE_PORT` (4311), `COMPANY_PUSH_HOSTS` (dịch vụ thông báo đẩy thêm, hiếm khi cần), `COMPANY_MAX_CONCURRENT` (6), `COMPANY_DATA_DIR`, `COMPANY_LOCAL_DIR`, `COMPANY_WORKTREES_DIR`, `COMPANY_PROJECT_ROOT`.

## Skill bắt buộc

Nhân viên **phải** dùng skill, không chỉ được khuyên dùng. Mỗi file vai trò trong `teams/` khai mục `required_skills`:

```yaml
required_skills:
  start: [ponytail]      # phải gọi trước khi sửa file hay chạy lệnh
  min: 2                 # tùy chọn: tổng số skill khác nhau phải gọi trước khi làm, nhân viên tự chọn cái hợp
  finish: [verification-before-completion]   # phải gọi sau khi làm, trước khi nộp bài
```

- Hook `server/skill-gate.mjs` chặn thật: chưa gọi đủ `start`/`min` thì mọi thao tác sửa file và chạy lệnh bị từ chối (đọc file vẫn được); chưa gọi `finish` thì bị giữ lại, không nộp bài được. Giữ tối đa 2 lần, sau đó cho nộp nhưng ghi rõ vào bài để Trưởng nhóm xét.
- Skill phải có trong `skills` của vai trò và đã duyệt. Skill không nạp được thì không bị ép (nhật ký việc có cảnh báo).
- Antigravity (`agy`) không có chỗ chặn: nội dung skill bắt buộc được đưa thẳng vào lời nhắc.
- Trưởng nhóm và Giám đốc không nạp skill nên không áp dụng. Bỏ mục `required_skills` thì vai trò đó trở lại như cũ.

## Skill từ GitHub

Chỉ skill đã được duyệt và ghi trong `skills.lock` mới được nạp; sửa nội dung sau khi duyệt thì bị từ chối.

```
npm run skills list
npm run skills verify
npm run skills add <owner/repo/đường/dẫn> -- --exclude <file,thư mục> --yes
```

`skills add` tải đúng một commit vào `data/quarantine/` và liệt kê file (đánh dấu script, hook, nhị phân). **Hãy đọc `SKILL.md` và mọi script ở đó trước khi duyệt.** Sau đó thêm tên skill vào danh sách `skills` hoặc `stack_skills` trong file vai trò.

Skill thiết kế và công cụ đã duyệt thêm theo yêu cầu (6/11/2026):

| Skill | Nguồn | Ai nạp |
|-------|-------|--------|
| `impeccable` | pbakaus/impeccable (Apache-2.0), **đã bỏ thư mục `scripts/`** | Frontend, luôn nạp |
| `design-taste-frontend` | tasteskill (MIT) | Không ai nạp mặc định; dùng để thi đấu với `impeccable` (xem [Thi đấu skill](#thi-đấu-skill-so-sánh-hai-bộ-skill)) |
| `headroom` | headroomlabs-ai/headroom (Apache-2.0) | Backend, khi stack trong `local/project.md` có "LLM" |
| `agent-desktop`, `agent-desktop-windows` | vercel-labs/agent-desktop (Apache-2.0) | QA, luôn nạp (rộng quyền: chỉ là hướng dẫn, QA vẫn chỉ chạy được lệnh trong `allowed_commands`; xem ghi chú trong `teams/quality/qa.md`) |
| `webapp-testing` | anthropics/skills | QA, luôn nạp (script `with_server.py` chạy lệnh tùy ý; vẫn chỉ chạy được lệnh trong `allowed_commands`) |
| `differential-review` | trailofbits/skills (CC BY-SA 4.0), bỏ thư mục `agents/` và `assets/` | Bảo mật |
