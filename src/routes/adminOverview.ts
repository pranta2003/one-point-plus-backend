import { Router } from "express";
import { prisma } from "../db";
import { requireAdmin } from "../lib/adminAuth";

const router = Router();

const EXCLUDED_REVENUE_STATUSES = ["cancelled", "returned"] as const;

router.get("/admin/overview", requireAdmin, async (_req, res, next) => {
  try {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const fourteenDaysAgo = new Date(startOfToday.getTime() - 13 * 24 * 60 * 60 * 1000);
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

    const [
      todayAgg,
      sevenDayAgg,
      thirtyDayAgg,
      totalRevenueAgg,
      deliveredAgg,
      pendingCodAgg,
      statusGroups,
      activeCartsCount,
      abandonedCartsAgg,
      totalCustomers,
      unreadOpenMessages,
      allVariants,
      guardrailBlockedCount,
      recentOrdersForSeries,
      recentOrders,
      orderItemsForTop,
    ] = await Promise.all([
      prisma.order.aggregate({
        _sum: { total_tk: true },
        where: {
          created_at: { gte: startOfToday },
          status: { notIn: [...EXCLUDED_REVENUE_STATUSES] },
        },
      }),
      prisma.order.aggregate({
        _sum: { total_tk: true },
        where: {
          created_at: { gte: sevenDaysAgo },
          status: { notIn: [...EXCLUDED_REVENUE_STATUSES] },
        },
      }),
      prisma.order.aggregate({
        _sum: { total_tk: true },
        where: {
          created_at: { gte: thirtyDaysAgo },
          status: { notIn: [...EXCLUDED_REVENUE_STATUSES] },
        },
      }),
      prisma.order.aggregate({
        _sum: { total_tk: true },
        _count: { _all: true },
        where: {
          status: { notIn: [...EXCLUDED_REVENUE_STATUSES] },
        },
      }),
      prisma.order.aggregate({
        _sum: { total_tk: true },
        where: { status: "delivered" },
      }),
      prisma.order.aggregate({
        _sum: { total_tk: true },
        where: {
          payment_method: "cod",
          payment_status: { not: "paid" },
          status: { notIn: [...EXCLUDED_REVENUE_STATUSES] },
        },
      }),
      prisma.order.groupBy({
        by: ["status"],
        _count: { _all: true },
      }),
      prisma.cartSession.count({
        where: {
          converted_order_id: null,
          item_count: { gt: 0 },
          last_active_at: { gte: twentyFourHoursAgo },
        },
      }),
      prisma.cartSession.aggregate({
        _count: { _all: true },
        _sum: { subtotal: true },
        where: {
          converted_order_id: null,
          item_count: { gt: 0 },
          last_active_at: {
            lt: twoHoursAgo,
            gte: fourteenDaysAgo,
          },
        },
      }),
      prisma.user.count(),
      prisma.supportMessage.count({ where: { status: "open" } }),
      prisma.productVariant.findMany({
        include: {
          product: {
            select: {
              id: true,
              slug: true,
              name_en: true,
              name_bn: true,
              is_active: true,
            },
          },
        },
        orderBy: { stock_qty: "asc" },
      }),
      prisma.chatLog.count({ where: { blocked_by_guardrail: true } }),
      prisma.order.findMany({
        where: {
          created_at: { gte: fourteenDaysAgo },
          status: { notIn: [...EXCLUDED_REVENUE_STATUSES] },
        },
        select: { created_at: true, total_tk: true },
      }),
      prisma.order.findMany({
        orderBy: { created_at: "desc" },
        take: 8,
        include: { items: true },
      }),
      prisma.orderItem.findMany({
        where: {
          order: {
            status: { notIn: [...EXCLUDED_REVENUE_STATUSES] },
          },
        },
        select: {
          product_id: true,
          product_name_en: true,
          product_name_bn: true,
          qty: true,
          unit_price_tk: true,
        },
      }),
    ]);

    const orderCountsByStatus: Record<string, number> = {
      new: 0,
      pending: 0,
      confirmed: 0,
      packed: 0,
      shipped: 0,
      delivered: 0,
      cancelled: 0,
      returned: 0,
    };
    for (const g of statusGroups) {
      orderCountsByStatus[g.status] = g._count._all;
    }

    const lowStockVariants = allVariants
      .filter((v) => v.product.is_active && v.stock_qty <= v.low_stock_threshold)
      .map((v) => ({
        id: v.id,
        product_id: v.product_id,
        product_name_en: v.product.name_en,
        product_name_bn: v.product.name_bn,
        slug: v.product.slug,
        size: v.size,
        sku: v.sku,
        stock_qty: v.stock_qty,
        low_stock_threshold: v.low_stock_threshold,
      }));

    // Top 5 products by quantity sold
    const productQtyMap = new Map<
      string,
      {
        product_id: string;
        name_en: string;
        name_bn: string;
        qty_sold: number;
        revenue_tk: number;
      }
    >();

    for (const item of orderItemsForTop) {
      const existing = productQtyMap.get(item.product_id) || {
        product_id: item.product_id,
        name_en: item.product_name_en || "Product",
        name_bn: item.product_name_bn || "পণ্য",
        qty_sold: 0,
        revenue_tk: 0,
      };
      existing.qty_sold += item.qty;
      if (typeof item.unit_price_tk === "number") {
        existing.revenue_tk += item.unit_price_tk * item.qty;
      }
      productQtyMap.set(item.product_id, existing);
    }

    const topProducts = Array.from(productQtyMap.values())
      .sort((a, b) => b.qty_sold - a.qty_sold)
      .slice(0, 5);

    // 14-day daily revenue series
    const seriesMap = new Map<string, { date: string; revenue: number; orders: number }>();
    for (let i = 0; i < 14; i++) {
      const d = new Date(fourteenDaysAgo.getTime() + i * 24 * 60 * 60 * 1000);
      const key = d.toISOString().slice(0, 10);
      seriesMap.set(key, { date: key, revenue: 0, orders: 0 });
    }
    for (const ord of recentOrdersForSeries) {
      const key = ord.created_at.toISOString().slice(0, 10);
      const entry = seriesMap.get(key);
      if (entry) {
        entry.revenue += ord.total_tk || 0;
        entry.orders += 1;
      }
    }

    const totalOrdersCount = Object.values(orderCountsByStatus).reduce(
      (sum, count) => sum + count,
      0
    );
    const pendingOrdersCount =
      (orderCountsByStatus.new || 0) + (orderCountsByStatus.pending || 0);
    const totalRevenueTk = totalRevenueAgg._sum.total_tk ?? 0;
    const codDueTk = pendingCodAgg._sum.total_tk ?? 0;

    return res.json({
      kpis: {
        total_orders: totalOrdersCount,
        pending_orders: pendingOrdersCount,
        total_revenue_tk: totalRevenueTk,
        cod_due_tk: codDueTk,
        total_customers: totalCustomers,
        low_stock_count: lowStockVariants.length,
      },
      total_orders: totalOrdersCount,
      pending_orders: pendingOrdersCount,
      total_revenue_tk: totalRevenueTk,
      cod_due_tk: codDueTk,
      revenue: {
        today_tk: todayAgg._sum.total_tk ?? 0,
        last_7d_tk: sevenDayAgg._sum.total_tk ?? 0,
        last_30d_tk: thirtyDayAgg._sum.total_tk ?? 0,
        total_tk: totalRevenueTk,
        delivered_tk: deliveredAgg._sum.total_tk ?? 0,
        pending_cod_collectible_tk: codDueTk,
      },
      order_counts_by_status: orderCountsByStatus,
      recent_orders: recentOrders,
      carts: {
        active_count: activeCartsCount,
        abandoned_count: abandonedCartsAgg._count._all,
        abandoned_value_tk: abandonedCartsAgg._sum.subtotal ?? 0,
      },
      total_customers: totalCustomers,
      unread_open_messages: unreadOpenMessages,
      low_stock_count: lowStockVariants.length,
      low_stock_variants: lowStockVariants,
      guardrail_blocked_chat_count: guardrailBlockedCount,
      top_products: topProducts,
      daily_revenue_14d: Array.from(seriesMap.values()),
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
