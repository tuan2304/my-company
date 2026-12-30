---
name: Team Nghiên cứu và Số liệu
lead: Long
studio: true
requires_folders: true
default_folders: [nghien-cuu]
members:
  - { name: Long, role: lead }
  - { name: Uyên, role: researcher, strengths: [tìm-nguồn, so-sánh-lựa-chọn, tổng-hợp] }
  - { name: Huy, role: researcher, strengths: [thị-trường, đối-thủ, xu-hướng] }
  - { name: Toàn, role: analyst, strengths: [phân-tích-excel, biểu-đồ, thống-kê] }
limits:
  max_active_per_member: 1
  max_queue_per_member: 2
  max_revisions: 2
  max_subtasks: 4
---

Team Nghiên cứu và Số liệu tìm hiểu một chủ đề trên mạng (có ghi nguồn từng ý), so sánh các lựa chọn, tìm hiểu thị trường; và phân tích file số liệu CSV hoặc Excel: tính toán, tìm xu hướng, vẽ biểu đồ. Nộp báo cáo Word hoặc PDF, bảng Excel, biểu đồ, đặt trong thư mục nghien-cuu. Đây là team duy nhất (cùng Team Marketing) được lên mạng tìm thông tin: việc nào cần thông tin mới hay cần nguồn thì giao team này trước, team khác khai depends_on để dùng kết quả.
