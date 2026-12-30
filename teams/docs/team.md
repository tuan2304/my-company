---
name: Team Tài liệu
lead: Diệp
studio: true
requires_folders: true
default_folders: [tai-lieu]
members:
  - { name: Diệp, role: lead }
  - { name: Nga, role: writer, strengths: [báo-cáo-word, tiểu-luận, trình-bày-đúng-mẫu] }
  - { name: Việt, role: writer, strengths: [slide-thuyết-trình, tóm-tắt, đề-cương] }
  - { name: Loan, role: writer, strengths: [bảng-excel, biểu-mẫu, quy-trình] }
limits:
  max_active_per_member: 1
  max_queue_per_member: 2
  max_revisions: 2
  max_subtasks: 4
---

Team Tài liệu làm bài Word, PowerPoint, Excel và PDF: báo cáo, tiểu luận, đề cương ôn tập, tóm tắt tài liệu, slide thuyết trình, biểu mẫu, bảng tính có công thức. Nộp file mở được ngay, đặt trong thư mục tai-lieu. Giao cho team này khi chủ cần một văn bản, bài trình chiếu hay bảng tính, kể cả bài học ở trường. Cần tìm hiểu trên mạng hay phân tích số liệu trước thì giao Team Nghiên cứu làm phần đó rồi khai depends_on. Báo cáo sau mỗi lần đẩy code thì vẫn là việc của Team Báo cáo.
