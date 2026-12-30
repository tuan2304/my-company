/** Lời giao việc này cần ra file tài liệu, số liệu, hình ảnh (không phải sửa mã nguồn)? Dùng để gợi ý làm ở Kho tài liệu. */
const WANTS = /(?:^|[^\p{L}])(?:word|docx|power\s?point|pptx|slide|excel|xlsx|bảng tính|tiểu luận|luận văn|báo cáo (?:thực tập|môn|cuối kỳ|nhóm|tuần|tháng|quý|năm)|đề cương|thuyết trình|tóm tắt (?:sách|bài|tài liệu|chương)|poster|banner|logo|tờ rơi|thiệp|danh thiếp|infographic|bài đăng|bài viết facebook|tiktok|reels|kịch bản|video|lịch đăng|khảo sát|phân tích số liệu|nghiên cứu)(?![\p{L}])/iu;
const CODE = /(?:^|[^\p{L}])(?:trang web|website|web app|giao diện|nút|màn hình|đăng nhập|lỗi|bug|code|api|component|menu|thanh toán|cơ sở dữ liệu|database)(?![\p{L}])/iu;
export const wantsFiles = (text: string): boolean => WANTS.test(text) && !CODE.test(text);

export const LIBRARY_FOLDER = 'Kho tai lieu My Company';
export const isLibrary = (root: string): boolean => root.replace(/[\\/]+$/, '').endsWith(LIBRARY_FOLDER);
