# Sequence Diagram: Đặt và Thanh toán đơn hàng (UC-CHECKOUT-01)

- **Task:** 2.2 – Sequence diagram cho use case trọng tâm (Task 1.3)
- **Use case:** UC-CHECKOUT-01 – Đặt món và Thanh toán không dùng tiền mặt (`use-case-checkout.md`)
- **Tệp nguồn / kết xuất:** `sequence-checkout.puml` / `sequence-checkout.svg`
- **Yêu cầu liên quan (SRS):** FR-02, FR-12, FR-13, FR-14 · NFR-03, NFR-07, NFR-09, NFR-10

![Sequence Diagram Đặt và Thanh toán đơn hàng](sequence-checkout.svg)

---

## 1. Các lifeline

| Lifeline | Vai trò | Thành phần mã nguồn |
| :--- | :--- | :--- |
| **Customer** | Khách hàng thao tác trên điện thoại/trình duyệt. | – |
| **Next.js UI** | Giao diện PWA mobile-first: giữ giỏ hàng, mở `CheckoutModal`, sinh `checkoutKey` & `paymentKey`, hiển thị loading/lỗi/xác nhận. | `apps/web/`: `/cart`, `CheckoutModal`, `/orders/[id]`, `ResumeVnpayPayment` |
| **NestJS API** | `JwtAuthGuard` (xác thực), `ValidationPipe` (validate DTO), `OrdersService`, `PaymentsService`, `VnpayCheckoutService`, `VnpayCallbackService`, `VnpayReconciliationService`. | `apps/api/`: module `orders`, `payments`, `promotions`, `inventory`, `auth` |
| **Database** | PostgreSQL: `orders`, `order_items`, `payments`, `products`, `ingredients`, `recipe_items`, `ingredient_audit_logs`, `vouchers`, `users`, `loyalty_transactions`. | `apps/api/prisma/schema.prisma` |
| **Payment Gateway** | Cổng thanh toán: chế độ thử nghiệm (`MOCK`: Ví điện tử / Thẻ ngân hàng) và cổng `VNPAY` Sandbox (Redirect, IPN, Return, QueryDR). | `PaymentsService` (Mock) / `VnpayService` (VNPay Sandbox) |

---

## 2. Hợp đồng API được sử dụng

| API | Header bắt buộc | Request | Response chính |
| :--- | :--- | :--- | :--- |
| `POST /orders` | `Authorization: Bearer <JWT>`, `Idempotency-Key: checkoutKey` | `items[{productId, size, toppingIds?, quantity}]`, `voucherCode?`, `note?` | `201` `{orderId, orderCode, status: PENDING, subtotal, discountAmount, totalAmount, paymentExpiresAt, items[]}` · `200` (replay) · `400` · `401` · `409` (hết hàng) |
| `POST /payments` *(chế độ `MOCK`)* | `Authorization: Bearer <JWT>`, `Idempotency-Key: paymentKey` | `{orderId, paymentMethod: 'E_WALLET' \| 'BANK_CARD', simulateFailure?}` | `200` `{replayed, orderId, orderNumber, status: PAID, totalAmount, payment}` · `402` (`PAYMENT_FAILED`) · `403`/`409` (`OUT_OF_STOCK`, quá hạn 10 phút, quá 3 lần thử) |
| `POST /payments/vnpay/create` *(chế độ `VNPAY`)* | `Authorization: Bearer <JWT>`, `Idempotency-Key: paymentKey` | `{orderId}` | `200` `{replayed, orderId, paymentId, status: PENDING, paymentUrl, expiresAt}` · `400` · `409` |
| `GET /payments/vnpay/ipn` & `GET /payments/vnpay/return` | Chữ ký `vnp_SecureHash` | Query từ VNPay Sandbox | IPN: `{RspCode, Message}` (xác nhận `PAID` hoặc ghi `REFUND_REQUIRED` nếu hết hàng) · Return: `302 Redirect` về `/orders/:id` |
| `POST /payments/vnpay/reconcile` | `Authorization: Bearer <JWT>` | `{orderId}` | `200` `{orderId, status, canPay, message}` (đối soát `querydr` với VNPay) |
| `GET /orders/:id` | `Authorization: Bearer <JWT>` | – | `200` `{orderId, orderCode, status, totalAmount, paymentExpiresAt, refundRequest?, items[]}` (chỉ trả đơn của chính người dùng hoặc nhân viên) |

> Tên đường dẫn, trường dữ liệu (`toppingIds`, `quantity`, `totalAmount`, `paymentMethod: 'E_WALLET' | 'BANK_CARD'`) được thống nhất xuyên suốt với `class-domain.md`, `types/brewlite.ts`, `CreateOrderDto` và `CreatePaymentDto`.

---

## 3. Mô tả tuần tự các bước

Số bước trong bảng trùng khớp với số tự động (`autonumber`) trên sơ đồ.

### Giai đoạn 1 – Chuẩn bị thanh toán (bước 1–5, Happy Path bước 3–4)

| Bước | Mô tả |
| :---: | :--- |
| 1 | Khách hàng bấm **"Thanh toán"** tại màn hình Giỏ hàng (`/cart`). |
| 2 | *(E1)* Nếu chưa có JWT: UI lưu giỏ hàng vào `localStorage`, chuyển tới `/login?redirect=/cart`. Nhánh kết thúc; sau đăng nhập khách bấm lại. |
| 3 | Đã đăng nhập: UI mở `CheckoutModal` với tổng tiền, ô nhập mã giảm giá (`POST /promotions/apply`), ghi chú và lựa chọn phương thức thanh toán Ví điện tử (`E_WALLET`) / Thẻ ngân hàng (`BANK_CARD`). |
| 4 | Khách chọn phương thức và bấm xác nhận thanh toán. |
| 5 | UI khóa nút (chống bấm đúp, E5), sinh hai khóa UUID v4 (`checkoutKey` cho đơn hàng, `paymentKey` cho thanh toán) và lưu `pendingCheckout` vào `localStorage`. |

### Giai đoạn 2 – Tạo đơn hàng `PENDING` (bước 6–25, FR-12)

| Bước | Mô tả |
| :---: | :--- |
| 6 | UI gọi `POST /orders` kèm JWT, header `Idempotency-Key: checkoutKey` và nội dung giỏ hàng (`items`, `voucherCode?`, `note?`). **Không gửi tổng tiền.** |
| 7–9 | `JwtAuthGuard` kiểm tra chữ ký và thời hạn token (NFR-03). Sai/hết hạn → `401`, UI chuyển về `/login` và giữ giỏ hàng (E1). |
| 10–12 | `ValidationPipe` kiểm tra dữ liệu (giỏ không rỗng, `quantity >= 1`, `size` thuộc S/M/L – NFR-07). Sai → `400` kèm danh sách lỗi. |
| 13–15 | API tìm đơn có cùng `(userId, checkoutKey)`. Nếu đã có (client gửi lại) → kiểm tra hạn 10 phút rồi trả lại đơn cũ (`200 OK`), **không tạo đơn mới** (E4b). |
| 16–19 | **Bắt đầu transaction.** Đọc giá, topping, `stock`, `version` và voucher từ DB; **tính lại** thành tiền, giảm giá và tổng tiền ở backend (AC-12.3). |
| 20–22 | *(E2a)* Có món `stock < quantity` → `ROLLBACK`, trả `409` kèm thông tin món thiếu; UI yêu cầu khách sửa giỏ (A2). |
| 23–25 | Đủ hàng → `INSERT orders` (`PENDING`, `checkout_key = checkoutKey`) và `order_items` (lưu giá tại thời điểm đặt) → `COMMIT` → trả `201` `{orderId, orderCode, status: PENDING, totalAmount}`. |

### Giai đoạn 3 – Thanh toán không tiền mặt (bước 26–52, FR-13)

| Bước | Mô tả |
| :---: | :--- |
| 26–27 | UI gọi `POST /payments` (`MOCK`: `{orderId, paymentMethod, simulateFailure?}`) hoặc `POST /payments/vnpay/create` (`VNPAY`: `{orderId}`) kèm header `Idempotency-Key: paymentKey`. API kiểm tra JWT và validate DTO (thất bại → `401`/`400`). |
| 28–31 | API đọc đơn: đơn của người khác, đã ở trạng thái kết thúc (`PAID`, `COMPLETED`, `CANCELLED`) hoặc đã vượt quá 3 lần thử → `403`/`409` (AC-13.5). |
| 32–34 | API tra bảng `payments` theo `idempotency_key = paymentKey`. Nếu khóa **đã xử lý** → trả lại **đúng kết quả cũ** (header `Idempotent-Replayed: true`); **không thu tiền / không trừ kho lần hai** (AC-13.4; E4b, E5). |
| 35 | Khóa mới: xử lý thanh toán Mock (in-process) hoặc tạo giao dịch `PENDING` và điều hướng / nhận IPN từ cổng VNPay Sandbox. |
| 36–38 | *(E4c)* Giao dịch VNPay đang chờ xác nhận / đối soát → đơn giữ `PENDING` (trả lại `paymentUrl` nếu còn hạn); UI hiển thị "Đang xác nhận kết quả..." và kiểm tra / đối soát qua `POST /payments/vnpay/reconcile`. |
| 39 | Cổng thanh toán xác nhận thu tiền thành công (Mock hoặc VNPay IPN `00`). |
| 40–42 | **Bắt đầu transaction (`fulfillPaidOrderInTransaction`)**: khóa dòng `SELECT order, voucher, products, ingredients FOR UPDATE`, kiểm tra hạn 10 phút, trừ `products.stock` bằng optimistic locking (`version + 1`) và trừ tồn kho nguyên liệu `ingredients.stock` theo `recipe_items`. |
| 43–45 | *(E2b)* Hết hàng / hết voucher / quá hạn 10 phút sau khi thanh toán: ở chế độ `MOCK` (chưa thu tiền) → `ROLLBACK`, trả `409 OUT_OF_STOCK`; ở chế độ `VNPAY` (đã thu tiền) → chuyển đơn sang `CANCELLED`, ghi `payments = SUCCESS` kèm `errorCode = REFUND_REQUIRED` để nhân viên xử lý hoàn tiền. |
| 46–48 | Trừ tồn kho thành công → trong cùng transaction: ghi `ingredient_audit_logs` (`ORDER_DEDUCT`), cập nhật `orders = PAID` (lưu `paid_ingredient_deductions`), `payments = SUCCESS`, ghi `loyalty_transactions`, cộng `users.loyalty_points`, tăng `vouchers.used_count + 1` → `COMMIT` → trả `200 {replayed: false, orderId, orderNumber, status: PAID, totalAmount, payment}`. |
| 49–52 | *(E3)* Cổng từ chối (`simulateFailure` hoặc VNPay báo lỗi) → `payments = FAILED`, `orders = PAYMENT_FAILED` (hoặc `CANCELLED` nếu là lần thử thứ 3); **không** trừ kho, **không** cộng điểm, **không** dùng voucher; trả `402 Payment Required`. UI báo lỗi, giữ giỏ, cho **"Thử lại"** / **"Đổi phương thức"** với `paymentKey` mới (đơn `PAYMENT_FAILED → PENDING`, tối đa 3 lần). |

### Giai đoạn 4 – Thông báo kết quả cuối cùng (bước 53–60, FR-14)

| Bước | Mô tả |
| :---: | :--- |
| 53–56 | UI tại trang `/orders/:id` gọi `GET /orders/:id` để lấy trạng thái chính xác từ hệ thống (nguồn dữ liệu đúng), chỉ trả đơn của chính người dùng. |
| 57–58 | `PAID` (hoặc `PREPARING / READY / COMPLETED`): UI xóa giỏ hàng & `pendingCheckout` (`completePaidCheckout`), hiển thị màn hình xác nhận (dấu tick, mã đơn `#orderCode`, trạng thái `PAID`, "Mời tới quầy lấy nước", nút "Về trang chủ" / "Xem lịch sử") – AC-14.1, AC-14.2. |
| 59 | `PAYMENT_FAILED` hoặc `CANCELLED`: thông báo lỗi rõ ràng, nút "Thử thanh toán lại" (nếu `< 3` lần & còn hạn 10 phút) / "Về giỏ hàng" – AC-14.3. |
| 60 | `PENDING` (chưa có kết quả): hiển thị đồng hồ đếm ngược hạn 10 phút, tự động poll `GET /orders/:id` (3s/lần, tối đa 20 lần) và nút "Kiểm tra trạng thái" / "Tiếp tục thanh toán". |

---

## 4. Cơ chế Idempotency

| Nội dung | Thiết kế hiện thực |
| :--- | :--- |
| **Khóa** | UI sinh 2 khóa UUID v4 riêng biệt lưu trong `localStorage`: `checkoutKey` (cho `POST /orders`) và `paymentKey` (cho `POST /payments` hoặc `POST /payments/vnpay/create`). |
| **Lưu trữ trong DB** | Lưu trực tiếp trên cột unique `orders.checkout_key` và `payments.idempotency_key` (không cần bảng `idempotency_keys` rời). |
| **Gửi lại cùng khóa** | `POST /orders`: trả lại đơn đã tạo (`200 OK`). `POST /payments`: phát lại đúng kết quả cũ kèm header `Idempotent-Replayed: true` (hoặc trả lại `paymentUrl` còn hạn với VNPay), không thu tiền và không trừ kho lần hai. |
| **Khi nào dùng khóa mới** | Khi khách chủ động thử lại sau một lần thanh toán thất bại đã xác nhận (`402 PAYMENT_FAILED`, E3). |

---

## 5. Transaction và trạng thái đơn

| Transaction | Vị trí | Nội dung | Nếu lỗi |
| :--- | :--- | :--- | :--- |
| **T1 – Tạo đơn** | Bước 16–24 | Đọc giá/stock sản phẩm & voucher, kiểm tra tồn kho, `INSERT orders` + `order_items`. | `ROLLBACK`, không có đơn nào được tạo (AC-12.5). |
| **T2 – Ghi nhận thanh toán thành công** | Bước 40–47 | Khóa dòng `FOR UPDATE`, kiểm tra hạn 10 phút, trừ `products.stock` (optimistic locking `version`) + trừ `ingredients.stock` (`recipe_items`), ghi `ingredient_audit_logs`, `orders = PAID`, `payments = SUCCESS`, loyalty, voucher. | `MOCK`: `ROLLBACK` trả `409`. `VNPAY` (đã thu tiền): `orders = CANCELLED`, `payments = SUCCESS (REFUND_REQUIRED)` để hoàn tiền (E2b). |

Chuyển trạng thái trong sơ đồ:
`PENDING → PAID` (thanh toán thành công) · `PENDING → PAYMENT_FAILED` (cổng từ chối, lần 1–2) · `PAYMENT_FAILED → PENDING` (thử lại, tối đa 3 lần) · `PENDING/PAYMENT_FAILED → CANCELLED` (thất bại lần thứ 3, hết hàng sau khi trả qua VNPay, hoặc quá **10 phút** chưa thanh toán theo `ORDER_PAYMENT_WINDOW_MS`).

---

## 6. Truy vết với Use case và SRS

| Nội dung trên sơ đồ | Luồng trong `use-case-checkout.md` | Yêu cầu / Tiêu chí chấp nhận |
| :--- | :--- | :--- |
| Bấm "Thanh toán", kiểm tra JWT, chuyển `/login` | Happy Path bước 3; **E1** | FR-02, NFR-03 |
| Mở `CheckoutModal`, chọn Ví (`E_WALLET`) / Thẻ (`BANK_CARD`), áp voucher | Happy Path bước 3–4; **A1** | FR-13, FR-16 |
| Validate dữ liệu ở backend | Happy Path bước 4 | NFR-07, AC-12.2 |
| Tạo đơn `PENDING`, tính lại tiền ở backend | Happy Path bước 4 | FR-12, AC-12.1, AC-12.3 |
| Transaction T1 + rollback khi hết hàng | **E2a** | NFR-10, AC-12.4, AC-12.5 |
| Thanh toán kèm `Idempotency-Key` (`MOCK` / `VNPAY`) | Happy Path bước 5 | FR-13 |
| Trừ kho sản phẩm & nguyên liệu, `PAID`, cộng điểm, dùng voucher | Happy Path bước 6 | FR-13, AC-13.2, NFR-10 |
| Hết hàng sau khi thanh toán → rollback (`MOCK`) hoặc chờ hoàn tiền (`VNPAY`) | **E2b** | NFR-10, NFR-09 |
| Nhánh `alt` thanh toán thất bại, thử lại tối đa 3 lần | **E3** | AC-13.3, AC-14.3, NFR-09 |
| Gửi lại cùng khóa, đối soát VNPay, chống bấm đúp | **E4b–c, E5** | AC-13.4, NFR-08, NFR-09 |
| Không thanh toán đơn người khác / đơn đã kết thúc | – | AC-13.5, NFR-04 |
| Trang `/orders/:id`: xóa giỏ khi `PAID`, hiển thị xác nhận / lỗi / chờ | Happy Path bước 7 | FR-14, AC-14.1–14.3 |

---

## 7. Giả định thiết kế (đã thống nhất khi hiện thực)

1. **Hai lời gọi riêng:** `POST /orders` tạo đơn ở trạng thái `PENDING` (với `checkoutKey`), `POST /payments` (hoặc `POST /payments/vnpay/create`) thực hiện thanh toán (với `paymentKey`).
2. **Hỗ trợ 2 chế độ cổng thanh toán (`GET /payments/config`):** `MOCK` xử lý mô phỏng trực tiếp trong `PaymentsService` (hỗ trợ chọn `E_WALLET` / `BANK_CARD` và `simulateFailure`); `VNPAY` tích hợp cổng VNPay Sandbox qua Redirect, IPN (`GET /payments/vnpay/ipn`), Return URL và đối soát `QueryDR` (`POST /payments/vnpay/reconcile`).
3. **Trừ kho khi thanh toán thành công (T2):** Trừ đồng thời `products.stock` (optimistic locking theo `version`) và `ingredients.stock` (theo công thức `recipe_items`), kèm ghi nhật ký `ingredient_audit_logs` và lưu `paid_ingredient_deductions` để hoàn kho chính xác nếu đơn được duyệt hoàn tiền về sau.
4. **Voucher** được kiểm tra trong T1; lượt dùng (`usedCount`) chỉ bị cộng khi đơn chuyển sang `PAID` trong T2 (A1).
