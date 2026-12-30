---
name: viet-tai-lieu
description: Viết báo cáo, tiểu luận, bài học, tóm tắt, biểu mẫu bằng Markdown rồi đổi ra Word và PDF bằng công cụ make_file của công ty. Dùng khi sản phẩm cần nộp là file .docx hoặc .pdf nhiều chữ.
---

# Viết tài liệu ra Word và PDF

## Trình tự

1. Đọc yêu cầu và tài liệu chủ gửi. Trả lời trước ba câu: ai đọc, đọc xong họ làm gì, dài bao nhiêu.
2. Lập dàn ý: mỗi mục trả lời một câu hỏi của người đọc. Tiêu đề mục nói lên nội dung ("Chi phí tăng vì giá bột"), tránh chung chung ("Phân tích").
3. Viết file nguồn `.md` trong thư mục con `nguon/`.
4. Gọi `make_file` với outputs gồm cả `.docx` và `.pdf`.
5. Mở các ảnh trong `.company-tmp/xem-thu/` bằng Read, sửa, tạo lại tới khi ưng.

```json
{ "source": "tai-lieu/bao-cao-quy-4/nguon/bao-cao.md", "outputs": ["tai-lieu/bao-cao-quy-4/Bao cao quy 4.docx", "tai-lieu/bao-cao-quy-4/Bao cao quy 4.pdf"] }
```

## Khai báo đầu file

```yaml
---
title: Báo cáo quý 4
subtitle: Tiệm bánh Mây
author: Nguyễn Văn A          # nhiều người thì viết thành danh sách [A, B]
date: Tháng 12 năm 2026
organization: Trường Đại học ... # chỉ khi cần trang bìa kiểu nhà trường
style: report                  # report | academic | letter | plain
cover: true                    # trang bìa riêng
toc: true                      # mục lục, dùng khi bài từ 6 trang
number_headings: true          # tự đánh số 1. 1.1.
header: Báo cáo quý 4
page_numbers: true
---
```

- `academic`: Times New Roman 13, giãn dòng 1,5, lề trái 3 cm, thụt đầu dòng. Dùng cho bài nộp ở trường. Trường có quy định khác thì đè bằng `font`, `size`, `line`, `margins: [trên, phải, dưới, trái]` (cm).
- `report`: báo cáo công việc. `letter`: thư, đơn. `plain`: tài liệu ngắn.
- Đừng tự gõ số vào tiêu đề khi đã bật `number_headings`, đừng tự viết mục lục.

## Viết được những gì

- Tiêu đề `#` tới `####`, **đậm**, *nghiêng*, danh sách lồng nhau, danh sách việc `- [ ]`, trích dẫn `>`, liên kết.
- Bảng Markdown. Ghi `Bảng: Tên bảng` ở dòng riêng ngay trên bảng để có tên và số thứ tự. Cột số canh phải bằng `---:`.
- Ảnh `![Tên hình](duong-dan.png)`, đường dẫn tính từ file nguồn, chỉ ảnh có trong dự án. Tên hình thành chú thích "Hình 1. ...".
- Chú thích cuối trang: `câu văn[^1]` và ở cuối file `[^1]: Tên tác giả, tên bài, năm, link`.
- Công thức ngắn trong dòng: `$Y = \overline{A} \cdot B$`, `$x_1^2$`, `$\frac{a}{b}$`, `$\sqrt{x}$`. Công thức nhiều tầng thì vẽ thành ảnh SVG.
- Sang trang: dòng `<!-- trang mới -->`.
- Biểu đồ: khối ` ```chart ` chứa JSON `{ "type": "bar", "title": "...", "unit": "triệu đồng", "labels": [...], "series": [{ "name": "...", "values": [...] }] }`. Loại: bar, hbar, line, area, pie, scatter.
- Sơ đồ, hình vẽ: viết file `.svg` rồi chèn như ảnh. Chữ trong hình từ 14 px trở lên.

## Viết cho hay

- Kết luận hoặc câu trả lời đặt ở đầu. Người bận chỉ đọc trang đầu.
- Mỗi đoạn một ý, 2 tới 5 câu. Câu ngắn. Bỏ câu nào xóa đi mà nghĩa không đổi.
- Con số đi kèm mốc so sánh ("46%, quý trước 31%").
- Bảng để so sánh nhiều mục theo cùng tiêu chí; danh sách cho các ý ngang hàng; còn lại viết thành đoạn văn.
- Tránh: "trong bối cảnh hiện nay", "không chỉ... mà còn", "đóng vai trò quan trọng", kết bài lặp lại mở bài.
- Bài giảng, bài ôn: công thức viết ra đủ, có hình hoặc sơ đồ, có ví dụ giải từng bước, cuối phần có câu tự kiểm tra kèm đáp án.

## Không được

- Không bịa số liệu, tên sách, trích dẫn, link. Thiếu thì ghi `[cần bổ sung: ...]` và nêu trong báo cáo.
- Bài nộp cho trường: ghi đúng tên và mã số chủ đưa, không đoán. Nhắc chủ đọc lại và chỉnh theo hiểu biết của mình trước khi nộp.
