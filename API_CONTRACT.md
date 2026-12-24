# API Contract: One Point Plus Frontend <-> Backend

> **Base URL:** `process.env.NEXT_PUBLIC_API_URL` (e.g. `https://api.onepointplus.com/api` or `http://localhost:4000/api`)  
> **Fallback Behavior:** When `NEXT_PUBLIC_API_URL` is unset or unreachable, `src/lib/api.ts` transparently serves and mutates in-memory/localStorage-backed seed data from `src/lib/mock-data.ts` so the frontend works standalone during parallel backend development.

---

## 1. Shared TypeScript Entities (`src/types/`)

### `Category`
```ts
export interface Category {
  id: string;
  slug: string;
  name_bn: string;
  name_en: string;
  sort_order: number;
  is_active: boolean;
  thumbnail_url?: string | null;
  parent_slug?: string | null; // optional grouping for mega-menu
}
```

### `ProductImage`
```ts
export interface ProductImage {
  id: string;
  product_id: string;
  url: string;
  alt_text: string;
  sort_order: number;
}
```

### `Variant`
```ts
export interface Variant {
  id: string;
  product_id: string;
  colour: string;
  colour_hex?: string | null;
  size: string; // e.g., "M" | "L" | "XL" | "XXL" | "0-6M" | "6-12M"
  stock: number | null; // nullable — never fabricate stock if null
}
```

### `Product`
```ts
export type FabricType =
  | "Cotton"
  | "Pique"
  | "Linen"
  | "Silk"
  | "Wool"
  | "Fleece"
  | "Blend";

export interface Product {
  id: string;
  slug: string;
  name_bn: string;
  name_en: string;
  category_id: string;
  category?: Category;
  fabric: FabricType;
  price_tk: number | null; // null => display "ইনবক্সে দাম জানুন"
  description_bn: string;
  is_featured: boolean;
  is_winter_focus: boolean;
  is_active: boolean;
  created_at: string; // ISO 8601
  images: ProductImage[]; // 5-6 real photos or clearly marked placeholder slots
  variants: Variant[];
}
```

### `Order` & `OrderItem`
```ts
export type DeliveryZone = "inside_dhaka" | "outside_dhaka";
export type PaymentMethod = "cod" | "sslcommerz" | "bkash" | "nagad" | "rocket";
export type PaymentStatus =
  | "pending"
  | "paid"
  | "verification_pending"
  | "failed";
export type OrderStatus =
  | "new"
  | "confirmed"
  | "shipped"
  | "delivered"
  | "cancelled";

export interface OrderItemInput {
  product_id: string;
  colour: string;
  size: string;
  qty: number;
}

export interface OrderItem extends OrderItemInput {
  id: string;
  order_id: string;
  product_name_bn?: string;
  product_name_en?: string;
  unit_price_tk: number | null;
}

export interface CreateOrderPayload {
  customer_name: string;
  mobile: string;
  address: string;
  district: string;
  delivery_zone: DeliveryZone;
  payment_method: PaymentMethod;
  mfs_sender_number?: string | null;
  mfs_trx_id?: string | null;
  tran_id?: string | null;
  items: OrderItemInput[];
  note?: string;
}

export interface Order {
  id: string;
  order_code: string; // e.g., "OPP-1001"
  customer_name: string;
  mobile: string;
  address: string;
  district: string;
  delivery_zone: DeliveryZone;
  delivery_charge_tk: number;
  subtotal_tk: number;
  total_tk: number;
  has_inbox_priced_items: boolean;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  tran_id?: string | null;
  mfs_sender_number?: string | null;
  mfs_trx_id?: string | null;
  status: OrderStatus;
  created_at: string;
  items: OrderItem[];
}
```

### `Post` (Fabric Guide & Brand Content)
```ts
export type PostType = "selling" | "review" | "marketing";

export interface Post {
  id: string;
  slug: string;
  title_bn: string;
  title_en?: string;
  body_bn: string;
  type: PostType;
  fabric_tag?: FabricType | null;
  season_tag?: string | null; // e.g., "Winter", "All Year", "Summer"
  cover_image_url: string | null;
  published_at: string; // ISO 8601 (supports scheduled future publish time)
}
```

### `Settings`
```ts
export interface SiteSettings {
  brand_name: "One Point Plus";
  facebook_page_id: string; // "1571746892679063"
  facebook_page_url: string;
  delivery_inside_dhaka_tk: number; // 80
  delivery_outside_dhaka_tk: number; // 120
  announcement_bar_bn: string;
  active_season: "winter" | "summer" | "all";
  contact_phone: string | null; // null => TBD
  whatsapp_number: string | null; // null => TBD
  shop_address: string | null; // null => TBD
}
```

---

## 2. REST Endpoints

### Public Storefront Endpoints
| Method | Path | Query / Body | Response |
|---|---|---|---|
| `GET` | `/health` | — | `{ ok: true, db: "connected" }` |
| `GET` | `/settings` | — | `SiteSettings` |
| `GET` | `/categories` | — | `Category[]` (sorted by `sort_order`) |
| `GET` | `/products` | `?category=<slug>&fabric=<type>&q=<search>&featured=true&winter=true&priced_only=true&sort=newest\|price_asc\|price_desc` | `{ items: Product[], total: number }` |
| `GET` | `/products/[slug]` | — | `Product` (with `images[]`, `variants[]`, `category`) |
| `GET` | `/posts` | `?type=selling\|review\|marketing&fabric=<type>` | `Post[]` |
| `GET` | `/posts/[slug]` | — | `Post` |
| `POST` | `/orders` | `CreateOrderPayload` | `201 Created` -> `Order` |
| `POST` | `/api/payments/sslcommerz/init` | `SslcommerzInitPayload` | `{ mode: "remote" \| "sandbox", gateway_url?, tran_id, store_name, amount_tk }` |
| `GET` | `/orders/[order_code]` | `?mobile=<phone>` | `Order` (public lookup for confirmation/tracking) |

### Owner Admin Endpoints
> Protected by `Authorization: Bearer <token>` or `x-admin-key` header configured in backend.
| Method | Path | Body | Response |
|---|---|---|---|
| `GET` | `/admin/orders` | `?status=new\|confirmed\|shipped\|delivered\|cancelled` | `Order[]` |
| `PATCH` | `/admin/orders/[id]` | `{ status: OrderStatus }` | `Order` |
| `POST` | `/admin/products` | `CreateProductPayload` | `201 Created` -> `Product` |
| `PATCH` | `/admin/products/[id]` | `Partial<CreateProductPayload>` | `Product` |
| `DELETE` | `/admin/products/[id]` | — | `{ deleted: true }` |
| `POST` | `/admin/uploads` | `multipart/form-data` (`file`) | `{ url: string }` |
| `POST` | `/admin/posts` | `CreatePostPayload` | `201 Created` -> `Post` |
| `PATCH` | `/admin/posts/[id]` | `Partial<CreatePostPayload>` | `Post` |
| `PATCH` | `/admin/settings` | `Partial<SiteSettings>` | `SiteSettings` |

---

## 3. Error Format
All non-2xx responses return a standardized JSON envelope:
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "সঠিক মোবাইল নম্বর দিন",
    "details": { "mobile": "Must be a valid 11-digit Bangladeshi mobile number" }
  }
}
```
Frontend validates Bangladeshi mobile numbers (`^01[3-9]\d{8}$` or `+8801...`) client-side before `POST /orders` and displays inline Bangla error messages without losing form state.
