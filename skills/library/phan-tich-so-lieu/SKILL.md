---
name: phan-tich-so-lieu
description: Phân tích file CSV hoặc Excel bằng công cụ query_data, tìm điều đáng chú ý, vẽ biểu đồ và viết nhận xét đúng số. Dùng khi chủ đưa file số liệu và muốn biết nó nói lên điều gì.
---

# Phân tích số liệu

## 1. Xem file

Gọi `query_data` chỉ với `files` để biết các bảng, cột, kiểu dữ liệu. Rồi hỏi: bao nhiêu dòng, khoảng thời gian nào, mỗi dòng là gì (một đơn hàng, một ngày, một khách?).

## 2. Soát dữ liệu trước khi tính

```sql
SELECT COUNT(*) AS dong, COUNT(DISTINCT ma_don) AS don, SUM(doanh_thu IS NULL) AS thieu, MIN(ngay) AS tu, MAX(ngay) AS den, MIN(doanh_thu) AS thap, MAX(doanh_thu) AS cao FROM don_hang
```

Tìm: dòng trùng, ô trống, số âm, giá trị lạ, ngày viết nhiều kiểu, cùng một tên viết khác nhau, tháng cuối chưa đủ ngày. Cột số mà công cụ báo là "chữ" nghĩa là có ô lẫn chữ. Ghi lại cách xử lý; không lặng lẽ bỏ dòng.

## 3. Tính

- Mọi con số lấy từ `query_data`. Không cộng nhẩm, không ước lượng.
- Một câu hỏi, một câu SELECT. Ngày dạng 2026-12-31 thì gộp theo tháng bằng `substr(ngay, 1, 7)`.
- Có `median()` và `stddev()`. Dữ liệu lệch (vài đơn rất lớn) thì nêu trung vị, đừng chỉ nêu trung bình.
- So sánh phải cùng cỡ: cùng số ngày, cùng loại. Tỉ lệ phải kèm mẫu số ("12 trên 40 khách, 30%").
- Tổng các nhóm phải bằng tổng chung. Kiểm lại câu này mỗi lần.

## 4. Tìm điều đáng nói

Đi qua: tổng quan, theo thời gian, theo nhóm (lớn nhất, nhỏ nhất, thay đổi nhiều nhất), chỗ bất thường. Với mỗi phát hiện hỏi "vậy thì sao": chủ nên làm gì khác đi. Không trả lời được thì bỏ ra khỏi bài.

Hai thứ cùng tăng chưa chắc thứ này gây ra thứ kia: viết "đi cùng với", nêu cách kiểm chứng. Nhóm dưới 30 dòng thì nói là ít, chưa kết luận được.

## 5. Trình bày

- Báo cáo mở đầu bằng 3 phát hiện, mỗi phát hiện một câu có số. Tiếp theo mỗi phát hiện một mục: biểu đồ, nhận xét, gợi ý.
- Biểu đồ chỉ vẽ khi giúp thấy nhanh hơn đọc số; cách chọn loại nằm trong skill `lam-bang-tinh`. Số trong biểu đồ chép từ kết quả truy vấn.
- Kèm một file Excel các bảng đã tính để chủ dò lại.
- Mục cuối: dữ liệu đã xử lý thế nào, điều không trả lời được từ file này.
