import { Router } from "express";
import { prisma } from "../db";
import { requireAdmin } from "../lib/adminAuth";

const router = Router();

const EXCLUDED_SPENT_STATUSES = ["cancelled", "returned"];

router.get("/admin/customers", requireAdmin, async (req, res, next) => {
  try {
    const { q } = req.query;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (q && typeof q === "string" && q.trim()) {
      const term = q.trim();
      where.OR = [
        { full_name: { contains: term, mode: "insensitive" } },
        { email: { contains: term, mode: "insensitive" } },
        { mobile: { contains: term, mode: "insensitive" } },
        { district: { contains: term, mode: "insensitive" } },
      ];
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          full_name: true,
          email: true,
          mobile: true,
          address: true,
          district: true,
          avatar_url: true,
          auth_provider: true,
          created_at: true,
          updated_at: true,
        },
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      prisma.user.count({ where }),
    ]);

    const mobiles = users.map((u) => u.mobile).filter((m): m is string => Boolean(m));
    const userIds = users.map((u) => u.id);
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [orders, activeCarts] = await Promise.all([
      mobiles.length > 0
        ? prisma.order.findMany({
            where: { mobile: { in: mobiles } },
            select: {
              mobile: true,
              total_tk: true,
              status: true,
              created_at: true,
            },
            orderBy: { created_at: "desc" },
          })
        : Promise.resolve([]),
      userIds.length > 0
        ? prisma.cartSession.findMany({
            where: {
              user_id: { in: userIds },
              converted_order_id: null,
              item_count: { gt: 0 },
              last_active_at: { gte: twentyFourHoursAgo },
            },
            select: { user_id: true, item_count: true, subtotal: true },
          })
        : Promise.resolve([]),
    ]);

    const orderStatsByMobile = new Map<
      string,
      { order_count: number; lifetime_spent_tk: number; last_order_at: Date | null }
    >();

    for (const o of orders) {
      const current = orderStatsByMobile.get(o.mobile) || {
        order_count: 0,
        lifetime_spent_tk: 0,
        last_order_at: null,
      };
      current.order_count += 1;
      if (!EXCLUDED_SPENT_STATUSES.includes(o.status)) {
        current.lifetime_spent_tk += o.total_tk || 0;
      }
      if (!current.last_order_at || o.created_at > current.last_order_at) {
        current.last_order_at = o.created_at;
      }
      orderStatsByMobile.set(o.mobile, current);
    }

    const activeCartByUserId = new Map(
      activeCarts
        .filter((c): c is typeof c & { user_id: string } => Boolean(c.user_id))
        .map((c) => [c.user_id, c])
    );

    const items = users.map((u) => {
      const stats = u.mobile ? orderStatsByMobile.get(u.mobile) : undefined;
      const cart = activeCartByUserId.get(u.id);
      return {
        ...u,
        order_count: stats?.order_count ?? 0,
        lifetime_spent_tk: stats?.lifetime_spent_tk ?? 0,
        last_order_at: stats?.last_order_at ?? null,
        has_active_cart: Boolean(cart),
        active_cart_subtotal: cart?.subtotal ?? 0,
      };
    });

    return res.json({
      items,
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/admin/customers/:id", requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        full_name: true,
        email: true,
        mobile: true,
        address: true,
        district: true,
        avatar_url: true,
        auth_provider: true,
        created_at: true,
        updated_at: true,
      },
    });

    if (!user) {
      return res.status(404).json({
        error: { code: "NOT_FOUND", message: "Customer not found" },
      });
    }

    const msgOrConditions: any[] = [{ user_id: user.id }];
    if (user.email) msgOrConditions.push({ sender_contact: user.email });
    if (user.mobile) msgOrConditions.push({ sender_contact: user.mobile });

    const [orders, activeCart, supportMessages] = await Promise.all([
      user.mobile
        ? prisma.order.findMany({
            where: { mobile: user.mobile },
            include: { items: true },
            orderBy: { created_at: "desc" },
          })
        : Promise.resolve([]),
      prisma.cartSession.findFirst({
        where: {
          user_id: user.id,
          converted_order_id: null,
          item_count: { gt: 0 },
        },
        orderBy: { last_active_at: "desc" },
      }),
      prisma.supportMessage.findMany({
        where: { OR: msgOrConditions },
        orderBy: { created_at: "desc" },
      }),
    ]);

    return res.json({
      customer: user,
      orders,
      active_cart: activeCart,
      support_messages: supportMessages,
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/admin/carts", requireAdmin, async (req, res, next) => {
  try {
    const { filter = "all", q } = req.query;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const skip = (page - 1) * limit;

    const now = new Date();
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

    const where: any = {};

    if (filter === "active") {
      where.converted_order_id = null;
      where.item_count = { gt: 0 };
      where.last_active_at = { gte: twentyFourHoursAgo };
    } else if (filter === "abandoned") {
      where.converted_order_id = null;
      where.item_count = { gt: 0 };
      where.last_active_at = { lt: twoHoursAgo, gte: fourteenDaysAgo };
    } else if (filter === "converted") {
      where.converted_order_id = { not: null };
    }

    if (q && typeof q === "string" && q.trim()) {
      const term = q.trim();
      where.OR = [
        { session_id: { contains: term, mode: "insensitive" } },
        { customer_name: { contains: term, mode: "insensitive" } },
        { customer_contact: { contains: term, mode: "insensitive" } },
      ];
    }

    const [items, total, activeCount, abandonedAgg, convertedCount] = await Promise.all([
      prisma.cartSession.findMany({
        where,
        include: {
          user: {
            select: { id: true, full_name: true, email: true, mobile: true },
          },
        },
        orderBy: { last_active_at: "desc" },
        skip,
        take: limit,
      }),
      prisma.cartSession.count({ where }),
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
          last_active_at: { lt: twoHoursAgo, gte: fourteenDaysAgo },
        },
      }),
      prisma.cartSession.count({
        where: { converted_order_id: { not: null } },
      }),
    ]);

    return res.json({
      items,
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
      summary: {
        active_count: activeCount,
        abandoned_count: abandonedAgg._count._all,
        abandoned_value_tk: abandonedAgg._sum.subtotal ?? 0,
        converted_count: convertedCount,
      },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
