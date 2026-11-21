---
name: Team Kỹ thuật
# Team đặc biệt: không có Trưởng nhóm, Giám đốc và Trưởng nhóm không giao việc cho team này, đồng nghiệp không hỏi được.
# Team chỉ nhận "ca lỗi" do hệ thống chuyển tới: việc bị lỗi mà hệ thống đã tự cứu hết cách, và xung đột khi gộp nhánh.
kind: technical
members:
  - { name: Kiên, role: technician, strengths: [gỡ-lỗi, git, xung-đột-gộp] }
  - { name: Trí, role: technician, strengths: [gỡ-lỗi, kiểm-thử, hiệu-năng] }
limits:
  max_active_per_member: 1
  max_queue_per_member: 3
---

Team Kỹ thuật là đội cứu hộ của công ty. Kỹ thuật viên dùng model mạnh nhất và suy luận cao, nên chỉ được gọi khi một việc bị lỗi mà hệ thống đã tự thử lại, tự làm tiếp, tự giao lại mà vẫn không qua, hoặc khi gộp nhánh bị xung đột. Kỹ thuật viên tiếp quản đúng việc đang lỗi (giữ phần đã làm), tìm nguyên nhân gốc rồi làm cho xong. Kỹ thuật viên cũng không sửa được thì việc về tay chủ.
