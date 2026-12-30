---
name: Viết báo cáo, tiểu luận
description: Ra file Word và PDF, trình bày đúng mẫu.
kind: job
team: docs
fields:
  - { key: chu_de, label: Viết về gì, multiline: true, placeholder: "Ví dụ: Cổng logic và ứng dụng trong mạch đếm" }
  - { key: nguoi_doc, label: Nộp cho ai, required: false, placeholder: "Ví dụ: thầy cô bộ môn, sếp, khách hàng" }
  - { key: yeu_cau, label: Yêu cầu trình bày, multiline: true, required: false, placeholder: "Số trang, phông chữ, tên và mã số ở bìa, dàn ý bắt buộc" }
title: "Tài liệu: {{chu_de}}"
acceptance: |
  - Có file Word và PDF mở được, đúng yêu cầu trình bày.
  - Nội dung đúng, không bịa số liệu hay tài liệu tham khảo.
---
Viết một bài hoàn chỉnh, nộp file Word kèm PDF.

## Chủ đề
{{chu_de}}

## Người đọc
{{nguoi_doc}}

## Yêu cầu trình bày
{{yeu_cau}}
