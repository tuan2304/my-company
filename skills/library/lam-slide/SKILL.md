---
name: lam-slide
description: Làm bài thuyết trình PowerPoint từ file .slides.json bằng công cụ make_file của công ty, có sẵn 13 mẫu trang. Dùng khi cần file .pptx hoặc slide để trình bày.
---

# Làm slide PowerPoint

Viết file `nguon/<tên>.slides.json`, rồi gọi `make_file` với outputs gồm `.pptx` và `.pdf`. Chữ, bảng, biểu đồ trong PowerPoint đều sửa được. Công cụ báo trang nào nhiều chữ quá: bớt chữ hoặc tách trang, đừng bỏ qua cảnh báo.

## Dàn bài trước, đẹp sau

- Viết ra một câu mà người nghe phải nhớ. Mọi trang phải phục vụ câu đó; trang nào không phục vụ thì bỏ.
- Tiêu đề mỗi trang là một câu kết luận ("Khách chờ 11 phút vào giờ cao điểm"), không phải nhãn ("Thời gian chờ"). Chỉ đọc các tiêu đề từ đầu tới cuối cũng hiểu câu chuyện.
- Một trang một ý. Tối đa 6 ý, mỗi ý dưới 12 chữ. Phần giải thích dài để trong `notes` cho người nói.
- Khoảng một trang cho mỗi phút nói. Đổi mẫu trang cho đỡ đều, đừng để 4 trang bullets liền nhau.

## Cú pháp

```json
{
  "title": "Kế hoạch 2027",
  "footer": "Tiệm bánh Mây",
  "theme": { "name": "xanh" },
  "slides": [
    { "layout": "cover", "title": "...", "subtitle": "...", "author": "...", "image": "anh-bia.png" },
    { "layout": "bullets", "title": "...", "bullets": ["ý 1", { "text": "ý 2", "sub": ["ý con"] }], "image": "...", "notes": "lời nói" }
  ]
}
```

`theme.name`: `xanh`, `than` (xanh lá đậm), `do`, `toi` (nền tối). Đổi màu riêng: `"accent": "#C2410C"`, `accent2`, `dark`, `soft`; đổi chữ: `font`, `titleFont` (phông có sẵn trên Windows như Segoe UI, Georgia, Arial).

| layout | Trường | Dùng khi |
|---|---|---|
| cover | title, subtitle, author, image | trang đầu |
| section | number, title, subtitle | mở phần mới |
| bullets | title, bullets, image | vài ý ngắn |
| columns | title, columns: [{ title, bullets hoặc text }] (2 hoặc 3) | so sánh |
| cards | title, cards: [{ title, text }] (2 tới 6) | các mục ngang hàng |
| stats | title, stats: [{ value, label }] (1 tới 4), note | con số lớn |
| image | title, image, caption | để hình nói |
| table | title, header, rows (tối đa 10 dòng) | bảng ngắn |
| chart | title, chart, points | biểu đồ và nhận xét |
| timeline | title, steps: [{ title, text }] (2 tới 6) | lộ trình, quy trình |
| quote | text, by | lời nói thật, có người nói thật |
| closing | title, subtitle | việc cần làm tiếp |
| free | elements: [{ type: text, rect, image, chart; x, y, w, h }] (inch, khung 13.33 x 7.5) | tự dàn trang |

Mọi trang nhận thêm `subtitle`, `notes`, `dark: true`, `background: "#RRGGBB"`. `chart` viết như trong skill lam-bang-tinh: `{ "type": "bar", "labels": [...], "series": [{ "name", "values" }], "unit": "..." }`.

Ảnh tính đường dẫn từ file nguồn. Không có ảnh hợp thì dùng cards, stats, chart; đừng chèn ảnh cho có.

## Trước khi nộp

Mở ảnh xem thử (4 trang một ảnh). Kiểm: chữ nhỏ nhất đọc được từ cuối phòng không, có trang nào trống quá hoặc đặc quá, số liệu khớp nguồn, trang cuối nói rõ cần ai làm gì.
