---
name: lam-bang-tinh
description: Làm bảng tính Excel có công thức sống, định dạng, dòng tổng và biểu đồ từ file .sheet.json bằng công cụ make_file; vẽ biểu đồ ra ảnh từ .chart.json. Dùng khi cần file .xlsx hoặc hình biểu đồ.
---

# Làm bảng tính Excel và biểu đồ

## Bảng tính

Viết `nguon/<tên>.sheet.json`, gọi `make_file` với output `.xlsx`.

```json
{ "sheets": [{
  "name": "Chi phí", "title": "Chi phí tháng 12",
  "columns": [
    { "header": "Hạng mục", "width": 28 },
    { "header": "Số lượng", "format": "integer", "total": "sum" },
    { "header": "Đơn giá", "format": "money" },
    { "header": "Thành tiền", "format": "money", "total": "sum" },
    { "header": "Ngày", "format": "date" }
  ],
  "rows": [ ["Bột mì", 20, 18000, "=B4*C4", "2026-12-03"] ],
  "charts": [{ "type": "bar", "title": "Chi phí theo hạng mục", "labels": "Hạng mục", "series": ["Thành tiền"] }],
  "note": "Đơn giá theo hóa đơn tháng 12."
}] }
```

- `format`: text, integer, number, money (đồng), percent (ghi 0.25 cho 25%), date (ghi "2026-12-03"). Số ghi dạng số, không ghi "1.200.000" trong ngoặc kép. Mã số, số điện thoại để `text`.
- Có `title` thì dòng dữ liệu đầu tiên là dòng 4, không có thì là dòng 2. Công thức viết theo ô thật, bằng tên hàm tiếng Anh, dấu phẩy ngăn cách: `=SUM(D4:D20)`, `=IF(B4>10,"Đủ","Thiếu")`, `='Chi phí'!D21`.
- `total`: "sum" hoặc "average" tự thêm dòng cuối.
- Số nào tính ra được từ số khác thì để công thức, để chủ sửa đầu vào là cả bảng đổi theo. Các giả định (lãi suất, tỉ lệ) để ở một trang "Giả định" riêng, công thức trỏ tới đó, không chôn số trong công thức.
- Biểu đồ: bar, hbar, line, area, pie; `labels` và `series` là tên cột. Nhiều dòng quá thì làm trang tổng hợp rồi vẽ từ trang đó.
- Dữ liệu nhiều dòng có sẵn trong CSV: đưa thẳng file `.csv` làm nguồn, hoặc dùng `query_data` với `save_as`.

Công cụ không tính trước kết quả công thức: Excel tính khi mở. Tự kiểm lại công thức bằng một dòng tính tay trong báo cáo.

## Biểu đồ ra ảnh

Viết `nguon/<tên>.chart.json`, output `.png` hoặc `.svg`:

```json
{ "type": "line", "title": "Lượt khách tăng đều từ tháng 3", "unit": "khách", "labels": ["T1","T2","T3"],
  "series": [{ "name": "Quận 1", "values": [120, 130, 180] }], "target": { "name": "Mục tiêu", "value": 150 }, "source": "Sổ bán hàng" }
```

Chọn loại theo câu hỏi: so sánh các mục → `hbar` (tên dài) hoặc `bar`; thay đổi theo thời gian → `line`; phần trong tổng thể, tối đa 6 phần → `pie`; hai đại lượng có liên quan không → `scatter` (`points: [[x, y], ...]`, kèm `xLabel`, `yLabel`); phần cộng dồn → `bar` với `"stacked": true`. Hai đại lượng khác đơn vị thì vẽ hai biểu đồ. Tiêu đề nói điều cần thấy, không chỉ nói tên số liệu.
