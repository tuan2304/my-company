---
name: Tìm hiểu một chủ đề
description: Tìm trên mạng, có ghi nguồn, trả lời thẳng câu hỏi của bạn.
kind: job
team: research
fields:
  - { key: cau_hoi, label: Bạn muốn biết gì, multiline: true, placeholder: "Ví dụ: Nên chọn máy in ảnh nào cho tiệm chụp nhỏ, dưới 15 triệu" }
  - { key: de_lam_gi, label: Để làm gì, required: false, placeholder: "Ví dụ: quyết định mua trong tháng này" }
title: "Tìm hiểu: {{cau_hoi}}"
acceptance: |
  - Câu trả lời nằm ngay đầu bài, mỗi ý quan trọng có nguồn mở được.
  - Nói rõ điều chưa chắc.
---
Tìm hiểu và viết báo cáo ngắn (Word và PDF) có ghi nguồn.

## Câu hỏi
{{cau_hoi}}

## Mục đích
{{de_lam_gi}}
