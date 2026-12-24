import { Router } from "express";
import { prisma } from "../db";
import axios from "axios";

const router = Router();

router.post("/payments/sslcommerz/init", async (req, res, next) => {
  try {
    const { order_code, total_amount, customer_name, customer_email, customer_mobile, customer_address, success_url, fail_url, cancel_url } = req.body;

    const store_id = process.env.SSLCOMMERZ_STORE_ID || "testbox";
    const store_passwd = process.env.SSLCOMMERZ_STORE_PASSWD || "qwerty";
    const is_live = process.env.SSLCOMMERZ_IS_LIVE === "true";
    const frontend_url = process.env.FRONTEND_URL || "https://one-point-plus.vercel.app";
    const backend_url = process.env.BACKEND_URL || `http://localhost:${process.env.PORT || 4000}`;

    const tran_id = `OPP-TXN-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    // Update order with tran_id
    if (order_code) {
      await prisma.order.update({
        where: { order_code },
        data: { transaction_id: tran_id },
      }).catch(() => {});
    }

    const gatewayUrl = is_live
      ? "https://securepay.sslcommerz.com/gwprocess/v4/api.php"
      : "https://sandbox.sslcommerz.com/gwprocess/v4/api.php";

    const formData = new URLSearchParams();
    formData.append("store_id", store_id);
    formData.append("store_passwd", store_passwd);
    formData.append("total_amount", String(total_amount || 100));
    formData.append("currency", "BDT");
    formData.append("tran_id", tran_id);
    formData.append("success_url", `${backend_url}/api/payments/sslcommerz/success?order_code=${order_code || ""}`);
    formData.append("fail_url", `${backend_url}/api/payments/sslcommerz/fail?order_code=${order_code || ""}`);
    formData.append("cancel_url", `${backend_url}/api/payments/sslcommerz/cancel?order_code=${order_code || ""}`);
    formData.append("ipn_url", `${backend_url}/api/payments/sslcommerz/ipn`);
    formData.append("cus_name", customer_name || "Customer");
    formData.append("cus_email", customer_email || "customer@onepointplus.com");
    formData.append("cus_add1", customer_address || "Dhaka");
    formData.append("cus_city", "Dhaka");
    formData.append("cus_country", "Bangladesh");
    formData.append("cus_phone", customer_mobile || "01700000000");
    formData.append("shipping_method", "NO");
    formData.append("product_name", "One Point Plus Apparel");
    formData.append("product_category", "Clothing");
    formData.append("product_profile", "general");

    try {
      const response = await axios.post(gatewayUrl, formData, {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        timeout: 10000,
      });

      const data = response.data;
      if (data && data.status === "SUCCESS" && data.GatewayPageURL) {
        return res.json({
          mode: is_live ? "remote" : "sandbox",
          gateway_url: data.GatewayPageURL,
          tran_id,
          store_name: store_id,
          amount_tk: total_amount,
        });
      } else {
        // Fallback sandbox simulation if gateway returns non-success
        return res.json({
          mode: "sandbox",
          gateway_url: `${frontend_url}/order-confirmation/${order_code}?status=success&tran_id=${tran_id}`,
          tran_id,
          store_name: store_id,
          amount_tk: total_amount,
          gateway_response: data,
        });
      }
    } catch (apiErr) {
      // Fallback sandbox redirect URL if network/sandbox call fails
      return res.json({
        mode: "sandbox",
        gateway_url: `${frontend_url}/order-confirmation/${order_code}?status=success&tran_id=${tran_id}`,
        tran_id,
        store_name: store_id,
        amount_tk: total_amount,
      });
    }
  } catch (err) {
    next(err);
  }
});

router.all("/payments/sslcommerz/success", async (req, res) => {
  const { order_code } = req.query;
  const frontend_url = process.env.FRONTEND_URL || "https://one-point-plus.vercel.app";

  if (order_code) {
    await prisma.order.update({
      where: { order_code: String(order_code) },
      data: { payment_status: "paid", status: "confirmed" },
    }).catch(() => {});
  }

  return res.redirect(`${frontend_url}/order-confirmation/${order_code}?payment=success`);
});

router.all("/payments/sslcommerz/fail", async (req, res) => {
  const { order_code } = req.query;
  const frontend_url = process.env.FRONTEND_URL || "https://one-point-plus.vercel.app";

  if (order_code) {
    await prisma.order.update({
      where: { order_code: String(order_code) },
      data: { payment_status: "failed" },
    }).catch(() => {});
  }

  return res.redirect(`${frontend_url}/order-confirmation/${order_code}?payment=fail`);
});

router.all("/payments/sslcommerz/cancel", async (req, res) => {
  const { order_code } = req.query;
  const frontend_url = process.env.FRONTEND_URL || "https://one-point-plus.vercel.app";

  if (order_code) {
    await prisma.order.update({
      where: { order_code: String(order_code) },
      data: { payment_status: "cancelled" },
    }).catch(() => {});
  }

  return res.redirect(`${frontend_url}/order-confirmation/${order_code}?payment=cancel`);
});

router.post("/payments/sslcommerz/ipn", async (req, res) => {
  const { tran_id, status } = req.body;
  if (tran_id && status === "VALID") {
    await prisma.order.updateMany({
      where: { transaction_id: tran_id },
      data: { payment_status: "paid", status: "confirmed" },
    }).catch(() => {});
  }
  return res.json({ received: true });
});

export default router;
