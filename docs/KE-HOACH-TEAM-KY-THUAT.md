# Kế hoạch: Team Kỹ thuật (kỹ thuật viên sửa lỗi)

> **Trạng thái (2026-11-21): đã làm xong cả 3 đợt.** Chủ chốt: 2 người Kiên, Trí; `opus` + `high`; có chuyển việc bị trả bài hết lần; tự động + có nút; làm cả 3 đợt. Phòng Kỹ thuật đặt ở tầng 2 (thay Phòng tập trung). Hướng dẫn dùng: docs/HUONG-DAN-CHI-TIET.md, mục "Team Kỹ thuật (đội cứu hộ)".

## 1. Mục tiêu

Thêm **Team Kỹ thuật** gồm các kỹ thuật viên dùng model cao nhất (`opus`) và mức suy luận cao (`effort: high`).

- **Không tham gia giao việc:** Giám đốc không giao cho họ, Trưởng nhóm không chia việc con cho họ, đồng nghiệp không hỏi họ, chủ không giao việc lẻ cho họ. Họ không có Trưởng nhóm.
- **Chỉ nhận "ca lỗi":** khi một việc bị lỗi mà hệ thống đã tự cứu hết cách (tự thử lại, tự làm tiếp, tự giao lại), việc đó được chuyển cho kỹ thuật viên thay vì dừng lại chờ bạn ngay.
- Kỹ thuật viên cũng không sửa được thì việc mới về **"Cần bạn quyết"**, như hiện nay.

```
Việc lỗi ──► hệ thống tự cứu (thử lại / làm tiếp / giao lại) ──► vẫn lỗi
                                                                     │
                                                                     ▼
                                                     Kỹ thuật viên tiếp quản (opus, high)
                                                       │                     │
                                                    sửa được              vẫn lỗi
                                                       ▼                     ▼
                                        nộp bài như bình thường     "Cần bạn quyết" (như nay)
                                        (Trưởng nhóm duyệt)
```

## 2. Khi nào chuyển cho Kỹ thuật

| Tình huống | Chuyển? | Ghi chú |
|---|---|---|
| Việc con lỗi (crash, lỗi Claude, lỗi nội bộ, hết lượt, quá giờ) **sau khi đã tự giao lại 1 lần** | Có | Hiện nay tới đây là dừng chờ bạn |
| Việc con lỗi với mã không tự giao lại được: `no_changes` (báo có file mà nhánh trống), `other` | Có | |
| Việc lẻ lỗi (sau lần tự thử lại khi crash) | Có | |
| Bị Trưởng nhóm trả bài hết số lần (`rejected_final`) | **Hỏi bạn** (câu 3) | Kỹ thuật viên sửa theo nhận xét lần cuối |
| Lỗi máy: không có lệnh claude (`no_claude`), engine chưa hỗ trợ, nhân viên bị xóa khỏi cấu hình, hết hạn mức | Không | Kỹ thuật viên cũng chạy trên cùng máy, chạy không được |
| Lượt của Trưởng nhóm / Giám đốc lỗi (lập kế hoạch, duyệt, kiểm tra) | Không | Đây là việc giao việc/đánh giá, đúng như bạn nói "không liên quan tới giao việc" |
| Xung đột khi gộp nhánh (việc lớn, yêu cầu ghép team, gộp việc phụ thuộc) | Có, **đợt 2** | Hiện nay chỉ giải thích, bạn phải gộp tay |
| Việc bạn tự bấm "Bỏ qua" / "Dừng" | Không | |

Mỗi việc chỉ tự động chuyển **một lần**. Bạn vẫn có nút **"Chuyển cho Kỹ thuật"** trong bảng xử lý lỗi để chuyển thêm lần nữa (kèm lời dặn) nếu muốn.

## 3. Kỹ thuật viên làm việc thế nào

**Tiếp quản đúng việc bị lỗi, không đẻ việc mới**, để mọi luồng sau đó (nộp bài, Trưởng nhóm duyệt, gộp nhánh, yêu cầu tiếp tục) chạy y như cũ.

- Bảng `tasks` thêm cột `technician` (tên kỹ thuật viên đang/đã tiếp quản) và `tech_handoffs` (số lần đã chuyển). Cột `member` vẫn giữ người làm gốc.
- **Ai chạy:** model, effort, số lượt, thời gian lấy từ vai trò kỹ thuật viên (`opus`, `high`, khoảng 80 lượt, 60 phút).
- **Được sửa ở đâu:** theo **team gốc và phạm vi việc gốc** (thư mục team trong hồ sơ dự án, phạm vi file của việc con, luật "chỉ ghi tài liệu" của team Thiết kế/Báo cáo/Bảo mật). Kỹ thuật viên không được sửa lấn sang file của việc con khác. Quy tắc của vai trò gốc (ví dụ QA chỉ sửa test) cũng được chép vào lời nhắc.
- **Làm trên phần đã có:** cùng nhánh, cùng thư mục làm việc (giữ bài dở), phiên mới. Thư mục làm việc mất thì tạo lại từ nhánh.
- **Đề bài = đề gốc + "Hồ sơ ca lỗi"**: mã lỗi và lời chẩn đoán, nội dung lỗi, vài dòng nhật ký cuối, các lần hệ thống đã tự cứu, nhận xét trả bài lần cuối (nếu có), danh sách file đã đổi. Dặn rõ: tìm nguyên nhân gốc trước, rồi hoàn thành việc và nộp bài theo bốn mục như mọi người.
- **Skill:** `systematic-debugging`, `verification-before-completion` + skill theo công nghệ của vai trò gốc (để làm đúng kiểu Supabase, v.v.).
- **Nộp bài:** việc con → Trưởng nhóm duyệt như thường (thấy dòng "Bài do kỹ thuật viên X sửa tiếp"). Trưởng nhóm trả bài thì kỹ thuật viên sửa tiếp. Việc lẻ → xong.
- **Hết người rảnh:** ca lỗi nằm hàng chờ của Team Kỹ thuật, không bị từ chối. Mỗi kỹ thuật viên làm 1 ca một lúc.
- **Kỹ thuật viên cũng lỗi:** về "Cần bạn quyết"; bảng xử lý lỗi ghi rõ "Kỹ thuật viên X đã thử, lỗi: ...".

## 4. Chặn không cho giao việc

- `teams/technical/team.md` khai `kind: technical`, **không có Trưởng nhóm** → `workTeams()` đã tự bỏ qua (Giám đốc không thấy team này).
- Thêm hàm `isTechnicalTeam(team)`, chặn ở: Trưởng nhóm giao việc con (`jobs.assign`), tự giao lại (`autoReassign`), hỏi đồng nghiệp (công cụ ask), giao việc lẻ (API và danh sách người trong giao diện), thi đấu skill.
- Kỹ thuật viên không có công cụ hỏi đồng nghiệp (chỉ được hỏi chủ một lần như mọi nhân viên).

## 5. Cấu hình đề xuất

`teams/technical/team.md`:
```yaml
name: Team Kỹ thuật
kind: technical
members:
  - { name: Kiên, role: technician, strengths: [gỡ-lỗi, git] }
  - { name: Trí,  role: technician, strengths: [gỡ-lỗi, kiểm-thử] }
limits:
  max_active_per_member: 1
  max_queue_per_member: 3
```

`teams/technical/technician.md`: `model: opus`, `effort: high`, công cụ Read/Grep/Glob/Edit/Write/Bash, `max_turns: 80`, `timeout_minutes: 60`.

Cấu hình máy chủ `techAuto` (bật/tắt tự chuyển), mặc định **bật**. Tắt thì chỉ còn nút bấm tay.

**Lưu ý hạn mức:** opus + high tốn hạn mức Pro nhiều nhất. Mỗi việc chỉ tự chuyển một lần nên số ca bị chặn trên. Khi hết hạn mức thì xoay engine/chờ hồi như mọi nhân viên.

## 6. Chia đợt

**Đợt 1: Team + tiếp quản việc "làm" bị lỗi** (phần lõi)
1. Team mới, `kind: technical`, chặn giao việc ở mọi đường (mục 4).
2. Cột `technician`, `tech_handoffs`; đếm tải của kỹ thuật viên theo cột `technician`.
3. `server/technician.mjs`: `shouldHandOff(task)` (luật ở mục 2), `handOff(task, {guidance, auto})` chọn kỹ thuật viên rảnh nhất, dựng "Hồ sơ ca lỗi", đưa việc về `queued`.
4. Gọi `handOff` tự động ở chỗ việc chuyển sang `failed` (sau `autoReassign` cho việc con; sau tự thử lại cho việc lẻ).
5. Runner: khi việc có `technician` thì chạy bằng vai trò kỹ thuật viên nhưng giữ phạm vi team gốc (lời nhắc, hook chặn file, `commitScope`).
6. Bảng xử lý lỗi: phương án "Chuyển cho Kỹ thuật" (nhận lời dặn); chẩn đoán ghi "Kỹ thuật viên đã thử" khi có.
7. Test: chuyển đúng/không chuyển đúng từng mã lỗi, chỉ tự chuyển 1 lần, phạm vi file theo team gốc, không giao việc được cho kỹ thuật viên, kỹ thuật viên lỗi thì về chủ, Trưởng nhóm duyệt bài của kỹ thuật viên.

**Đợt 2: Kỹ thuật viên gỡ xung đột gộp nhánh**
- Việc lớn gộp việc con bị xung đột, yêu cầu ghép kết quả các team bị xung đột, gộp việc phụ thuộc bị xung đột → tạo một ca `merge_fix` cho kỹ thuật viên trên thư mục gộp: giải xung đột, chạy test/typecheck, commit. Xong thì hệ thống chạy lại bước gộp và đi tiếp.
- Bảng xử lý lỗi của yêu cầu/việc lớn: thay "chỉ giải thích" bằng nút "Nhờ Kỹ thuật gỡ xung đột".

**Đợt 3: Giao diện và tài liệu**
- Văn phòng: phòng riêng "Phòng Kỹ thuật" (không xếp chung dãy bàn các team).
- Thẻ việc: nhãn "Kỹ thuật viên Kiên đang sửa"; bảng Công việc lọc được ca lỗi.
- Cài đặt: công tắc "Tự chuyển lỗi cho Kỹ thuật".
- Cập nhật HUONG-DAN-CHI-TIET.md và README.

## 7. Câu cần bạn chốt

1. Tên và số kỹ thuật viên: **2 người, Kiên và Trí**, được không?
2. ~~Mức suy luận~~ → **Đã chốt: `high`.**
3. Việc bị Trưởng nhóm trả bài hết số lần (`rejected_final`) có tự chuyển cho Kỹ thuật không? Đề xuất: **có**.
4. Tự động chuyển (đề xuất) hay chỉ khi bạn bấm nút?
5. Làm cả 3 đợt hay đợt 1 trước?
