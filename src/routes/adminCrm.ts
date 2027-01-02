import { Router } from "express";
import { prisma } from "../db";
import { requireAdmin } from "../lib/adminAuth";

const router = Router();

const EXCLUDED_SPENT_STATUSES = ["cancelled", "returned"];

interface OrderAggRow {
  id: string;
  user_id: string | null;
  mobile: string;
  district: string;
  address: string;
  total_tk: number;
  status: string;
  created_at: Date;
}

function computeMissingFields(fields: {
  email: string | null;
  phone: string | null;
  district: string | null;
  address: string | null;
}): string[] {
  const missing: string[] = [];
  if (!fields.email || !fields.email.trim()) missing.push("email");
  if (!fields.phone || !fields.phone.trim()) missing.push("phone");
  if (!fields.district || !fields.district.trim()) missing.push("district");
  if (!fields.address || !fields.address.trim()) missing.push("address");
  return missing;
}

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
        {
          orders: {
            some: {
              OR: [
                { mobile: { contains: term, mode: "insensitive" } },
                { district: { contains: term, mode: "insensitive" } },
                { order_code: { contains: term, mode: "insensitive" } },
              ],
            },
          },
        },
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

    const userIds = users.map((u) => u.id);
    const mobiles = users.map((u) => u.mobile).filter((m): m is string => Boolean(m));
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const orderOrConditions: any[] = [];
    if (userIds.length > 0) orderOrConditions.push({ user_id: { in: userIds } });
    if (mobiles.length > 0) orderOrConditions.push({ mobile: { in: mobiles } });

    const [matchedOrders, activeCarts] = await Promise.all([
      orderOrConditions.length > 0
        ? prisma.order.findMany({
            where: { OR: orderOrConditions },
            select: {
              id: true,
              user_id: true,
              mobile: true,
              district: true,
              address: true,
              total_tk: true,
              status: true,
              created_at: true,
            },
            orderBy: { created_at: "desc" },
          })
        : Promise.resolve([] as OrderAggRow[]),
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

    // Also pull any unlinked orders sharing a phone discovered on user's linked orders
    const discoveredMobiles = new Set<string>(mobiles);
    for (const o of matchedOrders) {
      if (o.mobile) discoveredMobiles.add(o.mobile);
    }
    const extraMobiles = Array.from(discoveredMobiles).filter((m) => !mobiles.includes(m));
    let allOrders: OrderAggRow[] = matchedOrders;
    if (extraMobiles.length > 0) {
      const extraOrders = await prisma.order.findMany({
        where: {
          mobile: { in: extraMobiles },
          user_id: null,
        },
        select: {
          id: true,
          user_id: true,
          mobile: true,
          district: true,
          address: true,
          total_tk: true,
          status: true,
          created_at: true,
        },
        orderBy: { created_at: "desc" },
      });
      const dedupMap = new Map<string, OrderAggRow>();
      for (const o of [...matchedOrders, ...extraOrders]) {
        dedupMap.set(o.id, o);
      }
      allOrders = Array.from(dedupMap.values()).sort(
        (a, b) => b.created_at.getTime() - a.created_at.getTime()
      );
    }

    const activeCartByUserId = new Map(
      activeCarts
        .filter((c): c is typeof c & { user_id: string } => Boolean(c.user_id))
        .map((c) => [c.user_id, c])
    );

    const items = users.map((u) => {
      // Collect orders belonging to this user by user_id OR matching mobile
      const userMobiles = new Set<string>();
      if (u.mobile) userMobiles.add(u.mobile);
      for (const o of allOrders) {
        if (o.user_id === u.id && o.mobile) {
          userMobiles.add(o.mobile);
        }
      }

      const userOrders = allOrders.filter(
        (o) => o.user_id === u.id || (o.user_id === null && userMobiles.has(o.mobile))
      );

      let totalSpentTk = 0;
      let lastOrderAt: Date | null = null;
      for (const o of userOrders) {
        if (!EXCLUDED_SPENT_STATUSES.includes(o.status)) {
          totalSpentTk += o.total_tk || 0;
        }
        if (!lastOrderAt || o.created_at > lastOrderAt) {
          lastOrderAt = o.created_at;
        }
      }

      const latestOrder = userOrders[0] || null;
      const resolvedPhone = u.mobile || latestOrder?.mobile || null;
      const resolvedDistrict = u.district || latestOrder?.district || null;
      const resolvedAddress = u.address || latestOrder?.address || null;

      const missingFields = computeMissingFields({
        email: u.email,
        phone: resolvedPhone,
        district: resolvedDistrict,
        address: resolvedAddress,
      });

      const cart = activeCartByUserId.get(u.id);

      return {
        id: u.id,
        full_name: u.full_name,
        email: u.email,
        mobile: resolvedPhone,
        phone: resolvedPhone,
        address: resolvedAddress,
        district: resolvedDistrict,
        avatar_url: u.avatar_url,
        auth_provider: u.auth_provider,
        created_at: u.created_at,
        updated_at: u.updated_at,
        order_count: userOrders.length,
        total_spent_tk: totalSpentTk,
        lifetime_spent_tk: totalSpentTk,
        last_order_at: lastOrderAt,
        missing_fields: missingFields,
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

    const orderOr: any[] = [{ user_id: user.id }];
    if (user.mobile) orderOr.push({ mobile: user.mobile });

    const msgOrConditions: any[] = [{ user_id: user.id }];
    if (user.email) msgOrConditions.push({ sender_contact: user.email });
    if (user.mobile) msgOrConditions.push({ sender_contact: user.mobile });

    const [orders, activeCart, supportMessages] = await Promise.all([
      prisma.order.findMany({
        where: { OR: orderOr },
        include: { items: true },
        orderBy: { created_at: "desc" },
      }),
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

    const latestOrder = orders[0] || null;
    const resolvedPhone = user.mobile || latestOrder?.mobile || null;
    const resolvedDistrict = user.district || latestOrder?.district || null;
    const resolvedAddress = user.address || latestOrder?.address || null;
    const totalSpentTk = orders.reduce(
      (sum, o) => (EXCLUDED_SPENT_STATUSES.includes(o.status) ? sum : sum + (o.total_tk || 0)),
      0
    );

    return res.json({
      customer: {
        ...user,
        mobile: resolvedPhone,
        phone: resolvedPhone,
        district: resolvedDistrict,
        address: resolvedAddress,
        order_count: orders.length,
        total_spent_tk: totalSpentTk,
        lifetime_spent_tk: totalSpentTk,
        missing_fields: computeMissingFields({
          email: user.email,
          phone: resolvedPhone,
          district: resolvedDistrict,
          address: resolvedAddress,
        }),
      },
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
