/**
 * Công cụ của công ty cấp cho Trưởng nhóm và Giám đốc qua MCP. Agent không tự do
 * gọi nhau: mọi giao việc và duyệt bài đều đi qua các công cụ này, nên được ghi lại, kiểm soát
 * (giới hạn tải, trùng phạm vi, số lần trả bài, đợt làm lại) và hiện lên giao diện.
 *
 * Mỗi công cụ chỉ dùng được ở một số loại lượt làm việc (kind):
 *   plan (Trưởng nhóm lập kế hoạch), review (Trưởng nhóm duyệt bài),
 *   dplan (Giám đốc lập kế hoạch), dreview (Giám đốc kiểm tra kết quả).
 * Nhân viên (kind work) chỉ có các công cụ hỏi (ask_lead, ask_colleague, call_meeting, ask_owner); bài nộp vẫn là báo cáo cuối của họ.
 * view_page (mở và dùng thử trang web của dự án) có ở lượt làm việc và hai lượt duyệt, chỉ khi dự án là trang web (runner.toolsFor).
 * `run` nhận ctx = { jobs, epics, questions, view }, lượt làm việc (task) và tham số.
 */

export const TOOLS = {
  get_team_workload: {
    kinds: ['plan'],
    description:
      'Xem tải hiện tại của từng nhân viên trong team: ai đang làm gì, ai còn chỗ nhận thêm việc, thế mạnh và model của mỗi người. ' +
      'Hãy gọi trước khi giao việc để chọn đúng người và tránh giao quá tải.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (ctx, task) => ctx.jobs.describeWorkload(task),
  },
  assign_to_member: {
    kinds: ['plan'],
    description:
      'Giao MỘT việc con cho MỘT nhân viên. Việc con phải tự chứa đủ thông tin để người nhận làm mà không cần hỏi lại. ' +
      'Hệ thống từ chối nếu người đó đã đủ việc, nếu phạm vi file chồng lấn với việc con khác của cùng việc lớn, hoặc nếu đã đủ số việc con tối đa.',
    inputSchema: {
      type: 'object',
      properties: {
        member: { type: 'string', description: 'Tên nhân viên nhận việc (lấy từ get_team_workload).' },
        title: { type: 'string', description: 'Tiêu đề ngắn của việc con, duy nhất trong việc lớn.' },
        description: { type: 'string', description: 'Mô tả đầy đủ: làm gì, ở đâu, hành vi mong muốn, ràng buộc.' },
        acceptance: { type: 'string', description: 'Tiêu chí hoàn thành kiểm chứng được, ví dụ "npm test chạy qua và có test cho X".' },
        files: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: 'Các file hoặc thư mục (tính từ gốc dự án) mà việc con này sẽ sửa. Không được chồng lấn với việc con khác.',
        },
        level: {
          type: 'string',
          enum: ['auto', 'easy', 'normal', 'hard'],
          description: 'Độ khó nếu bạn chắc chắn: easy (cơ học, nhỏ), normal, hard (cần suy nghĩ sâu). Bỏ trống hoặc auto để hệ thống tự đánh giá.',
        },
      },
      required: ['member', 'title', 'description', 'files'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.jobs.assign(task, args),
  },
  assign_contest: {
    kinds: ['plan'],
    description:
      'CHỈ cho việc lớn thi đấu skill: giao CÙNG MỘT việc cho HAI nhân viên khác nhau để so sánh hai cách làm. Gọi đúng một lần. ' +
      'Hệ thống tự gán ngẫu nhiên bộ skill cho từng người và ẩn danh khi chủ chọn. Được phép để hai người cùng sửa một phạm vi file (mỗi người một nhánh riêng, chỉ một nhánh được gộp).',
    inputSchema: {
      type: 'object',
      properties: {
        members: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2, description: 'Tên HAI nhân viên khác nhau (lấy từ get_team_workload).' },
        title: { type: 'string', description: 'Tiêu đề ngắn của việc.' },
        description: { type: 'string', description: 'Đề bài đầy đủ, dùng chung cho cả hai người. Không gợi ý phong cách thiết kế.' },
        acceptance: { type: 'string', description: 'Tiêu chí hoàn thành kiểm chứng được, dùng chung cho cả hai.' },
        files: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'File hoặc thư mục mà cả hai cùng sửa.' },
        level: { type: 'string', enum: ['easy', 'normal', 'hard'], description: 'Độ khó, áp cho cả hai để công bằng. Bỏ trống thì theo độ khó của việc lớn.' },
      },
      required: ['members', 'title', 'description', 'files'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.jobs.assignContest(task, args),
  },
  review_submission: {
    kinds: ['review'],
    description:
      'Đưa ra kết luận cho bài nộp đang được duyệt. Chỉ gọi MỘT lần. approve nếu đạt; reject kèm nhận xét cụ thể, làm theo được, ' +
      'để nhân viên sửa. Số lần được trả bài có giới hạn.',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: { type: 'integer', description: 'Số của việc đang duyệt (ghi ở đầu yêu cầu).' },
        verdict: { type: 'string', enum: ['approve', 'reject'] },
        feedback: { type: 'string', description: 'Nhận xét. Bắt buộc khi reject: nêu từng điểm cần sửa.' },
      },
      required: ['task_id', 'verdict'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.jobs.review(task, args),
  },

  // ---- Nhân viên làm việc: hỏi người khác khi vướng thật ----
  ask_lead: {
    kinds: ['work'],
    description:
      'Hỏi Trưởng nhóm của bạn MỘT câu khi vướng thật (đề bài mâu thuẫn, thiếu thông tin mà không đoán được từ code). ' +
      'Không dùng để thăm dò hay xin duyệt. Sau khi gọi, hãy KẾT THÚC lượt này ngay bằng một câu ngắn; hệ thống sẽ gọi bạn lại cùng câu trả lời. ' +
      'Mỗi việc chỉ được hỏi tối đa 2 lần.',
    inputSchema: {
      type: 'object',
      properties: { question: { type: 'string', description: 'Câu hỏi cụ thể, tự chứa đủ bối cảnh, tối đa 600 ký tự.' } },
      required: ['question'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.questions.ask(task, { kind: 'lead', question: args.question }),
  },
  ask_colleague: {
    kinds: ['work'],
    description:
      'Hỏi MỘT đồng nghiệp trong cùng team khi cần biết điều người đó nắm rõ hơn (code họ phụ trách, quy ước họ đã chọn). ' +
      'Người đó chỉ đọc code và trả lời, không làm thay bạn. Sau khi gọi, hãy KẾT THÚC lượt này ngay bằng một câu ngắn; hệ thống sẽ gọi bạn lại cùng câu trả lời.',
    inputSchema: {
      type: 'object',
      properties: {
        member: { type: 'string', description: 'Tên đồng nghiệp trong cùng team.' },
        question: { type: 'string', description: 'Câu hỏi cụ thể, tự chứa đủ bối cảnh, tối đa 600 ký tự.' },
      },
      required: ['member', 'question'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.questions.ask(task, { kind: 'colleague', member: args.member, question: args.question }),
  },
  ask_owner: {
    kinds: ['work'],
    description:
      'Hỏi CHÍNH CHỦ CÔNG TY (người thật) MỘT câu, chỉ khi cần một quyết định mà Trưởng nhóm và đồng nghiệp không quyết thay được ' +
      '(chọn giữa hai hướng đều hợp lý, đổi phạm vi, rủi ro mất dữ liệu, chi phí). Chủ có thể trả lời sau vài giờ nên đừng dùng cho điều nhỏ. ' +
      'Nên kèm 2 đến 4 phương án để chủ chọn nhanh. Sau khi gọi, hãy KẾT THÚC lượt này ngay bằng một câu ngắn; hệ thống sẽ gọi bạn lại cùng câu trả lời. Mỗi việc chỉ được hỏi chủ 1 lần.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Câu hỏi cụ thể, tự chứa đủ bối cảnh, tối đa 600 ký tự.' },
        options: { type: 'array', items: { type: 'string' }, maxItems: 4, description: 'Các phương án để chủ chọn (mỗi phương án ngắn gọn, tối đa 120 ký tự).' },
      },
      required: ['question'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.questions.ask(task, { kind: 'owner', question: args.question, options: args.options }),
  },
  call_meeting: {
    kinds: ['work'],
    description:
      'Họp ngắn: hỏi cùng một câu cho Trưởng nhóm và tối đa 2 đồng nghiệp cùng team, mỗi người trả lời riêng. Chỉ dùng cho quyết định ảnh hưởng nhiều người ' +
      '(đổi cách làm chung, xung đột phạm vi). Sau khi gọi, hãy KẾT THÚC lượt này ngay bằng một câu ngắn. Tính là một lần hỏi.',
    inputSchema: {
      type: 'object',
      properties: { question: { type: 'string', description: 'Vấn đề cần họp, cụ thể, tối đa 600 ký tự.' } },
      required: ['question'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.questions.ask(task, { kind: 'meeting', question: args.question }),
  },

  // ---- Giám đốc ----
  get_company_overview: {
    kinds: ['dplan', 'dreview'],
    description:
      'Xem các team của công ty: Trưởng nhóm, nhân viên, thế mạnh, tải hiện tại, giới hạn, và các việc đã tạo cho yêu cầu này. Gọi trước khi giao việc cho team.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (ctx, task) => ctx.epics.describeOverview(task),
  },
  set_brief: {
    kinds: ['dplan'],
    description:
      'Đặt tên ngắn và tiêu chí hoàn thành cho yêu cầu khi chủ chỉ viết mô tả. Gọi sau khi đọc code, trước khi giao việc cho team. ' +
      'Viết bằng lời thường vì chủ sẽ đọc; bám đúng điều chủ muốn, không thêm tính năng mới.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Tên yêu cầu, tối đa 80 ký tự, ví dụ "Đăng nhập bằng email".' },
        acceptance: { type: 'string', description: '2 đến 6 gạch đầu dòng, mỗi dòng là một điều kiểm tra được khi xong.' },
      },
      required: ['title', 'acceptance'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.epics.setBrief(task, args),
  },
  set_contract: {
    kinds: ['dplan'],
    description:
      'Chốt HỢP ĐỒNG CHUNG của yêu cầu khi nó cắt ngang nhiều team (đường dẫn và phương thức API, dữ liệu vào ra dạng JSON, mã lỗi, quy tắc xác thực, quy ước). ' +
      'Hợp đồng được đính kèm vào mọi việc của các team để Backend và Frontend làm song song mà vẫn khớp nhau. Gọi một lần, trước khi tạo việc cho team.',
    inputSchema: {
      type: 'object',
      properties: { contract: { type: 'string', description: 'Nội dung hợp đồng, cụ thể và đầy đủ.' } },
      required: ['contract'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.epics.setContract(task, args),
  },
  create_team_job: {
    kinds: ['dplan', 'dreview'],
    description:
      'Giao một việc cho MỘT team (không phải một người: Trưởng nhóm sẽ tự chia nhỏ). Khi lập kế hoạch, việc được tạo ở dạng nháp và chỉ chạy sau khi chủ duyệt kế hoạch. ' +
      'Khi kiểm tra kết quả, dùng để giao việc sửa lỗi (chỉ một đợt) và việc bắt đầu ngay trên mã đã ghép. ' +
      'depends_on là tiêu đề các việc phải xong và được ghép trước khi việc này bắt đầu (ví dụ việc test của team Chất lượng phụ thuộc việc của Backend và Frontend).',
    inputSchema: {
      type: 'object',
      properties: {
        team: { type: 'string', description: 'id hoặc tên team (xem get_company_overview).' },
        title: { type: 'string', description: 'Tiêu đề ngắn, duy nhất trong yêu cầu.' },
        description: { type: 'string', description: 'Mục tiêu, phạm vi, ràng buộc của việc cho team.' },
        acceptance: { type: 'string', description: 'Tiêu chí hoàn thành kiểm chứng được.' },
        depends_on: { type: 'array', items: { type: 'string' }, description: 'Tiêu đề các việc đã tạo mà việc này phải chờ.' },
      },
      required: ['team', 'title', 'description'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.epics.createTeamJob(task, args),
  },
  finish_epic: {
    kinds: ['dreview'],
    description:
      'Kết luận sau khi kiểm tra kết quả. accept: đạt, gửi báo cáo cho chủ duyệt. attention: chưa đạt và không còn lượt làm lại, cần chủ xem. ' +
      'Không gọi nếu bạn vừa giao việc làm lại.',
    inputSchema: {
      type: 'object',
      properties: {
        verdict: { type: 'string', enum: ['accept', 'attention'] },
        conclusion: {
          type: 'string',
          description: '1 đến 3 câu cho CHỦ (người không đọc code): tính năng đã dùng được chưa, có nên đưa vào sản phẩm chưa, vì sao. Lời thường, không tên file, không lệnh, không số việc.',
        },
        results: {
          type: 'array', items: { type: 'string' },
          description: 'Chủ nhận được gì, mỗi ý một câu, nói theo điều người dùng thấy hoặc làm được. Ví dụ: "Khách xem lại, tải và xóa được các ảnh đã chụp trên máy đó."',
        },
        remaining: {
          type: 'array', items: { type: 'string' },
          description: 'Điều còn thiếu, lỗi, rủi ro, phần chưa thử được. Mỗi ý nói rõ hậu quả với người dùng. Ví dụ: "Chụp lại ngay sau khi lưu thì ảnh cũ trong lịch sử bị mất." Không có thì để mảng rỗng.',
        },
        next_steps: {
          type: 'array', items: { type: 'string' },
          description: 'Việc chủ cần quyết hoặc cần làm tiếp, theo thứ tự ưu tiên. Không có thì để mảng rỗng.',
        },
        report: { type: 'string', description: 'Chi tiết kỹ thuật (Markdown, giao diện gập lại): team nào làm gì, file nào, đã chạy lệnh/test gì và kết quả, nguyên nhân và cách sửa của từng lỗi.' },
      },
      required: ['verdict', 'conclusion', 'results', 'remaining', 'next_steps', 'report'],
      additionalProperties: false,
    },
    run: (ctx, task, args) => ctx.epics.finish(task, args),
  },
};

TOOLS.view_page = {
  kinds: ['work', 'review', 'dreview'],
  description:
    'Mở trang web của CHÍNH DỰ ÁN (đúng mã trong thư mục hiện tại, kể cả phần vừa sửa) trong trình duyệt riêng của công ty, thử bấm/nhập rồi chụp ảnh. ' +
    'Trả về chữ, tiêu đề, nút bấm được, lỗi JavaScript, lỗi tải, tràn ngang và đường dẫn ảnh chụp để xem bằng Read. Không cần tự chạy dev server hay cài gì. ' +
    'Lần đầu có thể mất tới một, hai phút. Gọi lại không có path thì tiếp tục ở trang đang mở. Không mở được trang ngoài dự án.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Đường dẫn trong trang, ví dụ "/" hoặc "/gio-hang?ma=1". Bỏ trống = ở lại trang đang mở.' },
      size: { type: 'string', enum: ['desktop', 'tablet', 'mobile'], description: 'Cỡ màn hình: 1280, 820 hoặc 390 px. Mặc định desktop.' },
      full_page: { type: 'boolean', description: 'true = chụp cả trang dài thay vì phần đang thấy.' },
      steps: {
        type: 'array',
        maxItems: 15,
        description: 'Thao tác làm lần lượt trước khi chụp. Dừng ở thao tác đầu tiên không làm được.',
        items: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['click', 'hover', 'type', 'press', 'wait_text'] },
            target: { type: 'string', description: 'Chữ trên nút, nhãn của ô nhập, hoặc CSS selector (bắt đầu bằng "#", "." hoặc "css=").' },
            value: { type: 'string', description: 'type: chữ cần nhập (ô chọn: tên lựa chọn). press: tên phím (Enter, Tab, Escape, ArrowDown...). wait_text: chữ cần đợi hiện ra.' },
          },
          required: ['action'],
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  run: (ctx, task, args) => ctx.view(task, args),
};

/** Xưởng tạo file: chỉ cấp cho team khai `studio: true` (runner.toolsFor). */
TOOLS.make_file = {
  kinds: ['work'],
  studio: true,
  description:
    'Đổi nội dung bạn đã viết thành file chủ mở được. Viết file nguồn trước (Write), rồi gọi công cụ này; không cần chạy lệnh hay cài gì. ' +
    'Nguồn và kết quả: .md → .docx .pdf .png; .slides.json → .pptx .pdf; .sheet.json hoặc .csv → .xlsx; .chart.json → .png .svg; .html → .png .jpg .pdf .mp4; .svg → .png .pdf. ' +
    'Cú pháp từng loại nằm trong skill của bạn. Trả về cảnh báo (chữ tràn, sai số liệu...) và ảnh xem thử để bạn tự nhìn lại.',
  inputSchema: {
    type: 'object',
    properties: {
      source: { type: 'string', description: 'File nguồn, tính từ gốc dự án, ví dụ "tai-lieu/nguon/bao-cao.md".' },
      outputs: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 4, description: 'Các file cần tạo từ nguồn đó, ví dụ ["tai-lieu/Bao cao.docx", "tai-lieu/Bao cao.pdf"].' },
      width: { type: 'integer', description: 'Ảnh, video, biểu đồ: bề ngang (px). Bài vuông 1080, đứng 1080 x 1920, ngang 1920 x 1080.' },
      height: { type: 'integer', description: 'Ảnh, video, biểu đồ: bề cao (px).' },
      transparent: { type: 'boolean', description: 'PNG nền trong suốt (logo).' },
      seconds: { type: 'number', description: 'Video: dài bao nhiêu giây, tối đa 60. Ảnh từ trang có chuyển động: chụp ở giây này.' },
      fps: { type: 'integer', description: 'Video: số hình mỗi giây, 24 tới 30.' },
    },
    required: ['source', 'outputs'],
    additionalProperties: false,
  },
  run: (ctx, task, args) => ctx.make(task, args),
};
TOOLS.query_data = {
  kinds: ['work', 'review'],
  studio: true,
  description:
    'Tính trên file số liệu (CSV, TSV, XLSX, JSON) bằng SQL, kết quả đúng tuyệt đối. Bắt buộc dùng thay cho tự cộng nhẩm. ' +
    'Gọi lần đầu không có sql để xem các bảng, cột và ba dòng đầu; sau đó gọi lại với một câu SELECT của SQLite (có thêm median() và stddev()).',
  inputSchema: {
    type: 'object',
    properties: {
      files: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6, description: 'File số liệu, tính từ gốc dự án. Mỗi file (mỗi trang tính) là một bảng.' },
      sql: { type: 'string', description: 'Một câu SELECT hoặc WITH ... SELECT.' },
      save_as: { type: 'string', description: 'Lưu kết quả ra file .csv này (khi cần làm bảng Excel hay biểu đồ từ nhiều dòng).' },
    },
    required: ['files'],
    additionalProperties: false,
  },
  run: (ctx, task, args) => ctx.data(task, args),
};

export function toolsForKind(kind) {
  return Object.entries(TOOLS)
    .filter(([, def]) => def.kinds.includes(kind))
    .map(([name, def]) => ({ name, description: def.description, inputSchema: def.inputSchema }));
}

/** Tên đầy đủ mà Claude Code đặt cho công cụ MCP (máy chủ MCP tên "company"). */
export const mcpName = (tool) => `mcp__company__${tool}`;
