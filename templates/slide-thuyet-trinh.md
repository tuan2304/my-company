---
name: Làm slide thuyết trình
description: Ra file PowerPoint sửa được, kèm lời nói cho từng trang.
kind: job
team: docs
fields:
  - { key: chu_de, label: Trình bày về gì, multiline: true, placeholder: "Ví dụ: Kết quả thực tập ở 96 Studio" }
  - { key: thoi_gian, label: Nói trong bao lâu, required: false, placeholder: "Ví dụ: 10 phút" }
  - { key: nguoi_nghe, label: Ai nghe, required: false, placeholder: "Ví dụ: hội đồng chấm, khách hàng" }
title: "Slide: {{chu_de}}"
acceptance: |
  - Có file PowerPoint và PDF, mỗi trang một ý, chữ đọc được từ cuối phòng.
  - Mỗi trang có lời nói gợi ý trong phần ghi chú.
---
Làm một bài thuyết trình PowerPoint, kèm PDF và lời nói cho từng trang (ghi trong phần ghi chú của trang).

## Chủ đề
{{chu_de}}

## Thời lượng
{{thoi_gian}}

## Người nghe
{{nguoi_nghe}}
