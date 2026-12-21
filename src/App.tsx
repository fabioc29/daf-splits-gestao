"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import type { Session } from "@supabase/supabase-js";
import { readState, newIdentities, StateConflict } from "./crm/state-persistence";
import { mergeConcurrentState } from "./crm/state-merge";
import { FabioStateWriter } from "./crm/fabio-persistence";
import { LocalRecovery, optionalLocalGet, optionalLocalSet, optionalLocalRemove } from "./crm/local-recovery";
import { CRMFeedPanel } from "./crm/CRMFeedPanel";
import { withRegisteredBottleSizes } from "./stock/bottle-size";
import { normalizeTrackingCode, trackingAllowed, withTrackingCode } from "./sales/tracking";
import {
  listOrderRequests,
  orderErrorMessage,
  rejectOrderRequest,
  timeLeft,
  type CrmOrderRequest,
  type CrmOrdersSnapshot,
} from "./crm/order-requests";
import { SortableHeader, compareValues, useTableSort } from "./ui/SortableHeader";
import { askConfirm, showAlert } from "./ui/dialogs";
import { RowMenu } from "./ui/RowMenu";
import { ColorInput, ComboInput, DateInput, SysSelect } from "./ui/controls";
import {
  LayoutDashboard,
  ShoppingBag,
  UserRound,
  ClipboardCheck,
  Inbox,
  Box,
  ShoppingCart,
  Users,
  Building2,
  Wallet,
  Plus,
  Minus,
  Calculator,
  X,
  Check,
  Truck,
  Pencil,
  LogOut,
  Cloud,
  CloudOff,
  Trash2,
  Ban,
  Search,
  Clock3,
  History as HistoryIcon,
  ReceiptText,
  Printer,
  ChevronLeft,
  ChevronRight,
  Target,
  ChevronDown,
  SlidersHorizontal,
  Sun,
  Moon,
  TrendingUp,
  TrendingDown,
  Sparkles,
  DollarSign,
  PackageOpen,
  BarChart3,
  CalendarDays,
  Settings,
  Palette,
  RotateCcw,
  Copy,
  Menu,
  ArrowUp,
  ArrowDown,
  Image as ImageIcon,
  Trophy,
  Download,
  MapPin,
  Link2,
  MoreHorizontal,
  PieChart,
  Star,
  Tag,
  MessageCircle,
} from "lucide-react";
import { automaticPackaging, packaging, packagingOptions, PACKAGING_RULES } from "./packaging";
import { captureReport } from "./report";
import { isSupabaseConfigured, supabase } from "./supabase";
import {
  CatalogAdminPreview,
  catalogItemsFromProducts,
  catalogSettingsForPersistence,
  catalogSnapshotPayload,
  DEFAULT_CATALOG_SETTINGS,
  enrichCatalogItemsWithImages,
  type CatalogSettings,
} from "./Catalog";

type BottleHistoryEntry = {
  number: number;
  date?: string;
  purchaseId?: number;
  ml?: number;
  assumedSold?: boolean;
};

type SourceIdentity = { externalId?: string; legacyIds?: number[] };

type P = SourceIdentity & {
  id: number;
  /** Tamanho em ml do frasco atual, derivado do cadastro (ver stock/bottle-size.ts). */
  bottle?: number;
  /** Prioridade de recompra definida pelo fundador (sobrepõe a sugestão automática). */
  restockPriority?: "urgent" | "plausible" | "notRecommended" | "hidden";
  brand: string;
  name: string;
  category: string;
  gender?: string;
  stock: number;
  min: number;
  cost: number;
  apc: number;
  bottleNumber?: number;
  bottleHistory?: BottleHistoryEntry[];
  /** Preços de venda por número de frasco ("3" → preços do frasco nº 3). */
  bottlePrices?: Record<string, BottlePrice>;
};
/** Preços de um frasco: decantes por volume (ml → R$) e o APC. */
type BottlePrice = {
  decants: Record<string, number>;
  apc?: number;
  apcMl?: number;
};
/** Volumes de decante que podem ter preço. */
const PRICE_VOLUMES = [2, 3, 5, 7, 10, 15];
type S = {
  id: number;
  name: string;
  stock: number;
  unit: string;
  min: number;
  attachCost: boolean;
  cost?: number;
  activeLotQty?: number;
  activeLotPurchaseId?: number;
  pendingLots?: {
    purchaseId: number;
    qty: number;
    cost: number;
    unit?: string;
  }[];
};
type LeadSource = "Grupo 1" | "Grupo 2" | "Grupo 3" | "TikTok" | "Shopee";
const LEAD_SOURCES: LeadSource[] = ["Grupo 1", "Grupo 2", "Grupo 3", "TikTok", "Shopee"];
const MANUAL_LEAD_SOURCES: LeadSource[] = ["Grupo 1", "Grupo 2", "Grupo 3"];

type C = SourceIdentity & {
  id: number;
  name: string;
  phone: string;
  cpf: string;
  cep: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
  leadSource?: LeadSource;
  date: string;
  addresses: {
    label: string;
    value: string;
    complement?: string;
    district?: string;
    city?: string;
    state?: string;
  }[];
};
type L = {
  productId: number;
  ml: number;
  isApc?: boolean;
  unitCost?: number;
  bottleNumber?: number;
  /** Preço unitário combinado (pedidos vindos do CRM). */
  unitPrice?: number;
  /** Perfume do Fábio: nome do perfume (o item não é do estoque da DAF). O custo
   * por ml combinado com o Fábio fica em unitCost e vira conta a pagar para ele. */
  fabioPerfume?: string;
};
type Installment = { date: string; amount: number; paid?: boolean };
type V = SourceIdentity & {
  id: number;
  date: string;
  clientId: number;
  customerName?: string;
  items: L[];
  total: number;
  paid: number;
  payment: string;
  paymentNote?: string;
  dueDate?: string;
  installment?: number;
  installments?: Installment[];
  prepared: boolean;
  sent?: boolean;
  status?: string;
  expenses?: number;
  supplyOverrides?: Record<string, number>;
  channel?: "direct" | "marketplace";
  marketplace?: "TikTok Shop" | "Shopee";
  marketplaceFee?: number;
  marketplacePayoutReceived?: boolean;
  shippingCost?: number;
  shippingPaidBy?: "client" | "daf";
  shippingMethod?:
    | "Correios"
    | "Correios Sedex"
    | "Correios PAC"
    | "Correios Mini"
    | "Loggi"
    | "Jadlog"
    | "Uber/Pessoalmente"
    | "À definir"
    | "TikTok Shop"
    | "Shopee";
  accumulatingDecants?: boolean;
  preparationStatus?: "preparing" | "accumulating" | "waiting";
  // Índices dos itens (decantes) já feitos durante o preparo do pedido.
  preparedItems?: number[];
  mandaBem?: {
    envioId?: string;
    service?: string;
    status?: string;
    tracking?: string;
    createdAt?: string;
  };
  historical?: boolean;
  description?: string;
  sellerId?: number;
  /** Desconto concedido na venda (ex.: pedido aprovado do CRM). */
  discount?: { percent: number; reason?: string };
  /** Identificador do pedido no CRM que originou esta venda. */
  crmRequestId?: string;
  /** Motivo do desconto informado ao lançar a venda (opcional). */
  discountReason?: string;
  /** Revenda de perfume lacrado: o total da venda é só o lucro da operação. */
  sealedResale?: {
    /** Perfumes do pedido (vários lacrados no mesmo pedido). */
    lines?: { perfume: string; qty: number; salePrice?: number; cost?: number }[];
    /** Resumo dos perfumes (e formato antigo, de um perfume só). */
    perfume: string;
    qty: number;
    supplier?: string;
    salePrice?: number;
    cost?: number;
  };
  /** Pagamentos registrados pela baixa em Vendas a receber. */
  paymentHistory?: { date: string; amount: number; recordedAt?: string }[];
};
type B = {
  id: number;
  date: string;
  supplier: string;
  type: string;
  description: string;
  qty: number;
  total: number;
  mlPerBottle?: number;
  attachCost?: boolean;
  bottleNumbers?: number[];
  payment?: "À vista" | "À prazo";
  paid?: number;
  dueDate?: string;
  installment?: number;
  installments?: Installment[];
  arrivalStatus?: "pending" | "received";
  receivedAt?: string;
  productId?: number;
  perfumeBrand?: string;
  perfumeName?: string;
  perfumeCategory?: string;
  perfumeGender?: string;
  perfumeApc?: boolean;
  /** Cadastro escolhido no lançamento (recompra de um perfume que já existe). */
  perfumeProductId?: number;
  /** Conta a pagar ao Fábio pelos perfumes dele vendidos neste pedido. */
  fabioSaleId?: number;
};
type TeamMemberRole = "partner" | "employee";
type TeamMember = {
  id: number;
  name: string;
  role: TeamMemberRole;
  equityPercent?: number;
  salary?: number;
  commissionPercent?: number;
  position?: string;
  active?: boolean;
};

const DEFAULT_TEAM_MEMBERS: TeamMember[] = [
  { id: 1001, name: "Fábio Cardoso Cruz", role: "partner", equityPercent: 31.66, active: true },
  { id: 1002, name: "Davi Cesar Ferreira Costa", role: "partner", equityPercent: 31.66, active: true },
  { id: 1003, name: "Agnaldo Tavares Junior", role: "partner", equityPercent: 31.66, active: true },
  { id: 1004, name: "Gabriel Rodrigo dos Santos Miguel", role: "partner", equityPercent: 5, active: true },
];

type SupplierType =
  | "Fornecedor de perfumes"
  | "Fornecedor de suprimentos/insumos"
  | "Fornecedor geral"
  | "Outros";
const SUPPLIER_TYPES: SupplierType[] = [
  "Fornecedor de perfumes",
  "Fornecedor de suprimentos/insumos",
  "Fornecedor geral",
  "Outros",
];
type D = {
  products: P[];
  supplies: S[];
  clients: C[];
  sales: V[];
  purchases: B[];
  suppliers: string[];
  supplierTypes: Record<string, SupplierType>;
  supplierDates: Record<string, string>;
  brands: string[];
  orderSequenceVersion?: number;
  supplyInventoryVersion?: number;
  restockPrioritySeed?: number;
  hacivatBottleCorrectionVersion?: number;
  marketplacePayoutDays?: { "TikTok Shop": number; Shopee: number };
  catalogSettings: CatalogSettings;
  dashboardSupplyReportIds: number[];
  teamMembers: TeamMember[];
};
type Modal = { type: string; id?: number } | null;

const DEFAULT_MENU_ORDER = [
  "dashboard",
  "sales",
  "prepare",
  "shipping",
  "purchases",
  "stock",
  "registrations",
  "finance",
  "achievements",
  "settings",
];

type SystemPalette = {
  background: string;
  panel: string;
  panel2: string;
  panel3: string;
  sidebar: string;
  input: string;
  hover: string;
  line: string;
  lineStrong: string;
  text: string;
  muted: string;
  accent: string;
  accentStrong: string;
  gold: string;
  success: string;
  warning: string;
  danger: string;
  cyan: string;
  healthCritical: string;
  healthModerate: string;
  healthHealthy: string;
  paymentPix: string;
  paymentCard: string;
  paymentInstallment: string;
  paymentMarketplace: string;
  orderDirect: string;
  orderTiktok: string;
  orderShopee: string;
  orderCancelled: string;
  categoryNiche: string;
  categoryArabic: string;
  categoryDesigner: string;
};

const DARK_SYSTEM_PALETTE: SystemPalette = {
  background: "#090d14",
  panel: "#111722",
  panel2: "#161e2b",
  panel3: "#1b2534",
  sidebar: "#070a10",
  input: "#0d131d",
  hover: "#182232",
  line: "#263142",
  lineStrong: "#354256",
  text: "#f4f7fb",
  muted: "#8c98aa",
  // Modo noturno: destaque no dourado da identidade visual (antes era azul).
  accent: "#d5aa3d",
  accentStrong: "#b8902c",
  gold: "#d5aa3d",
  success: "#32bf8a",
  warning: "#f2b84b",
  danger: "#ef6670",
  cyan: "#54c7d4",
  healthCritical: "#e34b57",
  healthModerate: "#e7ad2f",
  healthHealthy: "#2fac7a",
  paymentPix: "#22a66f",
  paymentCard: "#2f80ed",
  paymentInstallment: "#e0b43c",
  paymentMarketplace: "#8b5cf6",
  orderDirect: "#22a66f",
  orderTiktok: "#5dc9d6",
  orderShopee: "#ee4d2d",
  orderCancelled: "#05070a",
  categoryNiche: "#e0b43c",
  categoryArabic: "#8b5cf6",
  categoryDesigner: "#2f80ed",
};

const LIGHT_SYSTEM_PALETTE: SystemPalette = {
  background: "#f2f5f9",
  panel: "#ffffff",
  panel2: "#f7f9fc",
  panel3: "#eef2f7",
  sidebar: "#ffffff",
  input: "#f8fafc",
  hover: "#edf1f7",
  line: "#dde3ec",
  lineStrong: "#cbd4e1",
  text: "#172033",
  muted: "#6e7a8c",
  accent: "#5b6ef5",
  accentStrong: "#4859db",
  gold: "#5b6ef5",
  success: "#168a65",
  warning: "#b87c18",
  danger: "#cf4654",
  cyan: "#168da0",
  healthCritical: "#d64b57",
  healthModerate: "#d79a1f",
  healthHealthy: "#198b63",
  paymentPix: "#168a65",
  paymentCard: "#2878d9",
  paymentInstallment: "#c38b23",
  paymentMarketplace: "#7650d6",
  orderDirect: "#168a65",
  orderTiktok: "#2aa7b8",
  orderShopee: "#df4a31",
  orderCancelled: "#7b8492",
  categoryNiche: "#c38b23",
  categoryArabic: "#7650d6",
  categoryDesigner: "#2878d9",
};

type LocalUiSettings = {
  appName: string;
  panelLabel: string;
  menuOrder: string[];
  menuZoom: number;
  darkPalette: SystemPalette;
  lightPalette: SystemPalette;
};

const DEFAULT_LOCAL_UI_SETTINGS: LocalUiSettings = {
  appName: "DAF Splits",
  panelLabel: "PAINEL ADMINISTRATIVO",
  menuOrder: [...DEFAULT_MENU_ORDER],
  menuZoom: 100,
  darkPalette: { ...DARK_SYSTEM_PALETTE },
  lightPalette: { ...LIGHT_SYSTEM_PALETTE },
};

function readLocalUiSettings(): LocalUiSettings {
  if (typeof window === "undefined")
    return {
      ...DEFAULT_LOCAL_UI_SETTINGS,
      menuOrder: [...DEFAULT_MENU_ORDER],
      darkPalette: { ...DARK_SYSTEM_PALETTE },
      lightPalette: { ...LIGHT_SYSTEM_PALETTE },
    };
  try {
    const stored = JSON.parse(
      window.localStorage.getItem("daf-ui-settings") || "null",
    );
    const storedOrder = Array.isArray(stored?.menuOrder)
      ? stored.menuOrder.filter(
          (id: unknown): id is string =>
            typeof id === "string" && DEFAULT_MENU_ORDER.includes(id),
        )
      : [];
    const legacyAccent =
      typeof stored?.accent === "string" ? stored.accent : undefined;
    const legacyGold =
      typeof stored?.gold === "string" ? stored.gold : undefined;
    const darkPalette = {
      ...DARK_SYSTEM_PALETTE,
      ...(stored?.darkPalette && typeof stored.darkPalette === "object"
        ? stored.darkPalette
        : {}),
      ...(legacyAccent
        ? { accent: legacyAccent, accentStrong: legacyAccent }
        : {}),
      ...(legacyGold ? { gold: legacyGold } : {}),
    };
    // Quem ainda usa o azul antigo (padrão anterior) no modo noturno passa a
    // usar o dourado da marca. Cores escolhidas manualmente são mantidas.
    const legacyDarkAccents = ["#7186ff", "#5b6ef5"];
    if (legacyDarkAccents.includes(String(darkPalette.accent).toLowerCase())) {
      darkPalette.accent = DARK_SYSTEM_PALETTE.accent;
      darkPalette.gold = DARK_SYSTEM_PALETTE.gold;
    }
    if (legacyDarkAccents.includes(String(darkPalette.accentStrong).toLowerCase())) {
      darkPalette.accentStrong = DARK_SYSTEM_PALETTE.accentStrong;
    }
    if (String(darkPalette.gold).toLowerCase() === "#7186ff") {
      darkPalette.gold = DARK_SYSTEM_PALETTE.gold;
    }
    const lightPalette = {
      ...LIGHT_SYSTEM_PALETTE,
      ...(stored?.lightPalette && typeof stored.lightPalette === "object"
        ? stored.lightPalette
        : {}),
      ...(legacyAccent
        ? { accent: legacyAccent, accentStrong: legacyAccent }
        : {}),
      ...(legacyGold ? { gold: legacyGold } : {}),
    };
    const menuOrder = [
      ...storedOrder,
      ...DEFAULT_MENU_ORDER.filter((id) => !storedOrder.includes(id)),
    ];
    // Usuários que já tinham uma ordem salva recebem o novo menu exatamente
    // abaixo de Financeiro. Depois disso, qualquer reordenação manual é respeitada.
    if (!storedOrder.includes("achievements")) {
      const currentIndex = menuOrder.indexOf("achievements");
      if (currentIndex >= 0) menuOrder.splice(currentIndex, 1);
      const financeIndex = menuOrder.indexOf("finance");
      menuOrder.splice(financeIndex >= 0 ? financeIndex + 1 : menuOrder.length, 0, "achievements");
    }
    return {
      appName:
        typeof stored?.appName === "string"
          ? stored.appName
          : DEFAULT_LOCAL_UI_SETTINGS.appName,
      panelLabel:
        typeof stored?.panelLabel === "string"
          ? stored.panelLabel
          : DEFAULT_LOCAL_UI_SETTINGS.panelLabel,
      menuOrder,
      menuZoom: Math.max(
        80,
        Math.min(130, Number(stored?.menuZoom) || 100),
      ),
      darkPalette,
      lightPalette,
    };
  } catch {
    return {
      ...DEFAULT_LOCAL_UI_SETTINGS,
      menuOrder: [...DEFAULT_MENU_ORDER],
      darkPalette: { ...DARK_SYSTEM_PALETTE },
      lightPalette: { ...LIGHT_SYSTEM_PALETTE },
    };
  }
}

const blank: D = {
  products: [],
  supplies: [],
  clients: [],
  sales: [],
  purchases: [],
  suppliers: [],
  supplierTypes: {},
  supplierDates: {},
  brands: [],
  marketplacePayoutDays: { "TikTok Shop": 9, Shopee: 7 },
  catalogSettings: { ...DEFAULT_CATALOG_SETTINGS },
  dashboardSupplyReportIds: [],
  teamMembers: DEFAULT_TEAM_MEMBERS.map((member) => ({ ...member })),
};
const brl = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const parseDecimal = (value: unknown) =>
  Number(String(value ?? "").trim().replace(",", ".")) || 0;

/** Remove volumes sem preço; devolve undefined quando não sobra nada. */
function cleanBottlePrice(price: Partial<BottlePrice> | undefined): BottlePrice | undefined {
  if (!price) return undefined;
  const decants: Record<string, number> = {};
  PRICE_VOLUMES.forEach((ml) => {
    const value = Math.round((Number(price.decants?.[String(ml)]) || 0) * 100) / 100;
    if (value > 0) decants[String(ml)] = value;
  });
  const apc = Math.round((Number(price.apc) || 0) * 100) / 100;
  const apcMl = Math.max(0, Math.round(Number(price.apcMl) || 0));
  if (!Object.keys(decants).length && !(apc > 0)) return undefined;
  return {
    decants,
    ...(apc > 0 ? { apc } : {}),
    ...(apc > 0 && apcMl > 0 ? { apcMl } : {}),
  };
}

function setBottlePrice(
  current: Record<string, BottlePrice> | undefined,
  bottleNumber: number,
  price: Partial<BottlePrice> | undefined,
) {
  const next = { ...(current || {}) };
  const cleaned = cleanBottlePrice(price);
  if (cleaned) next[String(bottleNumber)] = cleaned;
  else delete next[String(bottleNumber)];
  return Object.keys(next).length ? next : undefined;
}

function normalizeSearchValue(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function smartSearchMatch(query: unknown, ...values: unknown[]) {
  const rawQuery = String(query ?? "").trim();
  if (!rawQuery) return true;
  const normalizedQuery = normalizeSearchValue(rawQuery);
  const normalizedTarget = normalizeSearchValue(values.filter(Boolean).join(" "));
  const tokens = normalizedQuery.split(" ").filter(Boolean);
  const textMatch = tokens.every((token) => normalizedTarget.includes(token));
  if (textMatch) return true;
  const queryDigits = rawQuery.replace(/\D/g, "");
  if (queryDigits.length >= 3) {
    const targetDigits = values.join(" ").replace(/\D/g, "");
    if (targetDigits.includes(queryDigits)) return true;
  }
  return false;
}

function rebalancePartnerEquity(
  members: TeamMember[],
  editedId: number,
  requestedPercent: number,
) {
  const partners = members.filter((member) => member.role === "partner");
  const edited = partners.find((member) => member.id === editedId);
  if (!edited) return members;
  const percent = Math.max(0, Math.min(100, Number(requestedPercent) || 0));
  const others = partners.filter((member) => member.id !== editedId);
  if (!others.length) {
    return members.map((member) =>
      member.id === editedId ? { ...member, equityPercent: 100 } : member,
    );
  }
  const remaining = Math.max(0, 100 - percent);
  const currentOtherTotal = others.reduce(
    (sum, member) => sum + Math.max(0, Number(member.equityPercent) || 0),
    0,
  );
  let distributed = 0;
  const nextValues = new Map<number, number>();
  others.forEach((member, index) => {
    const next =
      index === others.length - 1
        ? Math.max(0, Number((remaining - distributed).toFixed(2)))
        : Number(
            (
              currentOtherTotal > 0
                ? remaining *
                  (Math.max(0, Number(member.equityPercent) || 0) /
                    currentOtherTotal)
                : remaining / others.length
            ).toFixed(2),
          );
    distributed += next;
    nextValues.set(member.id, next);
  });
  return members.map((member) =>
    member.id === editedId
      ? { ...member, equityPercent: Number(percent.toFixed(2)) }
      : nextValues.has(member.id)
        ? { ...member, equityPercent: nextValues.get(member.id) }
        : member,
  );
}

function parseBottleMarker(value: unknown) {
  const original = String(value || "").trim();
  const explicitMatch = original.match(/\s*\(\s*frasco\s*(\d+)\s*\)\s*$/i);
  const legacyMatch = original.match(/\s*\(\s*(\d{1,2})\s*\)\s*$/);
  const legacyNumber = legacyMatch ? Number(legacyMatch[1]) : 0;
  const match =
    explicitMatch || (legacyMatch && legacyNumber >= 1 && legacyNumber <= 20
      ? legacyMatch
      : null);
  const number = match ? Math.max(1, Number(match[1]) || 1) : undefined;
  const name = match ? original.slice(0, match.index).trim() : original;
  return { name, number };
}

function perfumeIdentity(brand: unknown, name: unknown) {
  return (
    String(brand || "").trim() +
    " " +
    parseBottleMarker(name).name
  )
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function pendingPerfumePurchases(d: D) {
  return d.purchases
    .filter(
      (purchase) =>
        purchase.type === "Perfume" && purchase.arrivalStatus === "pending",
    )
    .sort(
      (a, b) =>
        String(b.date || "").localeCompare(String(a.date || "")) ||
        Number(b.id) - Number(a.id),
    );
}

/** Todos os cadastros de um mesmo perfume (marca + nome), inclusive duplicados por UUID. */
function perfumeRecords(products: P[], brand: unknown, name: unknown) {
  const identity = perfumeIdentity(brand, name);
  return products.filter(
    (product) => perfumeIdentity(product.brand, product.name) === identity,
  );
}

/** Texto "Entrará como frasco nº 5" / "frascos nº 5 a 6". */
function bottleNumbersLabel(highest: number, qty: unknown) {
  const count = Math.max(1, Math.round(Number(qty) || 1));
  const first = highest + 1;
  return count === 1
    ? `Entrará como frasco nº ${first}.`
    : `Entrará como frascos nº ${first} a ${first + count - 1}.`;
}

/** Maior número de frasco já usado entre os cadastros de um perfume. */
function highestBottleNumber(records: P[]) {
  return records.reduce((max, product) => {
    const history = (product.bottleHistory || []).map((entry) =>
      Math.max(0, Number(entry.number) || 0),
    );
    return Math.max(max, Number(product.bottleNumber) || 0, ...history);
  }, 0);
}

/**
 * Cadastro que recebe os novos frascos quando o perfume tem mais de um
 * cadastro: o do frasco mais recente; empate → o que tem estoque; depois o mais novo.
 */
function perfumeTargetRecord(records: P[]) {
  return [...records].sort((a, b) => {
    const bottleDelta = highestBottleNumber([b]) - highestBottleNumber([a]);
    if (bottleDelta) return bottleDelta;
    const activeDelta = Number(b.stock > 0) - Number(a.stock > 0);
    if (activeDelta) return activeDelta;
    return Number(b.id) - Number(a.id);
  })[0];
}

function receivePerfumePurchase(
  state: D,
  purchaseId: number,
  receivedAt = today(),
  /** Número do primeiro frasco desta compra (ex.: frasco 1 vendido no sistema antigo). */
  firstBottleNumber?: number,
): D {
  const purchase = state.purchases.find((item) => item.id === purchaseId);
  if (
    !purchase ||
    purchase.type !== "Perfume" ||
    purchase.arrivalStatus === "received"
  ) {
    return state;
  }

  const brand = String(purchase.perfumeBrand || "").trim();
  const name = parseBottleMarker(purchase.perfumeName || "").name.trim();
  const qty = Math.max(1, Math.round(Number(purchase.qty) || 1));
  const mlPerBottle = Math.max(0, Number(purchase.mlPerBottle) || 0);
  const volume = qty * mlPerBottle;
  if (!brand || !name || volume <= 0) return state;

  // Recompra: soma no cadastro escolhido no lançamento ou, se houver mais de um
  // cadastro com o mesmo nome, no do frasco mais recente. A numeração continua
  // a partir do maior frasco já registrado entre todos os cadastros.
  const matchingProducts = perfumeRecords(state.products, brand, name);
  const chosen = purchase.perfumeProductId
    ? state.products.find((product) => product.id === purchase.perfumeProductId)
    : undefined;
  const existing =
    chosen && perfumeIdentity(chosen.brand, chosen.name) === perfumeIdentity(brand, name)
      ? chosen
      : perfumeTargetRecord(matchingProducts);
  const startingBottleNumber = Math.max(
    highestBottleNumber(matchingProducts),
    Math.max(1, Math.round(Number(firstBottleNumber) || 0)) - 1,
  );
  const bottleNumbers = Array.from(
    { length: qty },
    (_, index) => startingBottleNumber + index + 1,
  );
  const newBottleHistory = bottleNumbers.map((number) => ({
    number,
    date: receivedAt,
    purchaseId,
    ml: mlPerBottle,
  }));

  const productId =
    existing?.id ||
    Math.max(
      Date.now(),
      state.products.reduce(
        (max, product) => Math.max(max, Number(product.id) || 0),
        0,
      ) + 1,
    );

  const products = existing
    ? state.products.map((product) =>
        product.id === existing.id
          ? {
              ...product,
              name: parseBottleMarker(product.name).name,
              stock: product.stock + volume,
              cost:
                (product.cost * product.stock + Number(purchase.total || 0)) /
                (product.stock + volume || 1),
              apc: purchase.perfumeApc ? 1 : Math.min(1, product.apc),
              bottleNumber:
                bottleNumbers[bottleNumbers.length - 1] ||
                product.bottleNumber ||
                1,
              bottleHistory: [
                ...(product.bottleHistory ||
                  normalizeBottleHistory(
                    product,
                    product.bottleNumber || 1,
                  )),
                ...newBottleHistory,
              ],
            }
          : product,
      )
    : [
        ...state.products,
        {
          id: productId,
          brand,
          name,
          category: String(purchase.perfumeCategory || "Designer"),
          gender: String(purchase.perfumeGender || "Unissex"),
          stock: volume,
          min: 0,
          cost: Number(purchase.total || 0) / (volume || 1),
          apc: purchase.perfumeApc ? 1 : 0,
          bottleNumber: bottleNumbers[bottleNumbers.length - 1] || qty,
          bottleHistory: newBottleHistory,
        },
      ];

  const brands = state.brands.some(
    (item) =>
      item.localeCompare(brand, "pt-BR", { sensitivity: "base" }) === 0,
  )
    ? state.brands
    : [...state.brands, brand];

  return {
    ...state,
    products,
    brands,
    purchases: state.purchases.map((item) =>
      item.id === purchaseId
        ? {
            ...item,
            arrivalStatus: "received",
            receivedAt,
            productId,
            bottleNumbers,
          }
        : item,
    ),
  };
}

function productDisplayName(product: P) {
  return `${product.brand} ${product.name}`.trim();
}

/** Perfume do acervo pessoal do Fábio vendido pela DAF (não é do estoque da DAF). */
const FABIO_PRODUCT_ID = 0;
const isFabioItem = (item: L) => typeof item.fabioPerfume === "string";

/**
 * Valor por ml ao Fábio: obrigatório, mas pode ser zero ("0", "0,00", "00,00").
 * Aceita só um número não negativo, com vírgula ou ponto e até 2 casas.
 */
function isFabioCostFilled(value: unknown) {
  const text = String(value ?? "").trim().replace(/^R\$\s*/i, "");
  return /^\d+([.,]\d{1,2})?$/.test(text);
}

/** Nome do item de uma venda (perfume do estoque ou perfume do Fábio). */
function saleItemName(item: L, d: { products: P[] }, withBrand = true) {
  if (isFabioItem(item)) return `Perfume do Fábio: ${item.fabioPerfume || "sem nome"}`;
  const product = d.products.find((candidate) => candidate.id === item.productId);
  if (!product) return "Perfume";
  return withBrand ? `${product.brand} ${product.name}` : product.name;
}

/**
 * Mantém a conta a pagar ao Fábio de um pedido: ml × valor por ml de cada perfume
 * do Fábio. Venda cancelada ou sem perfume do Fábio remove a conta (se nada foi pago).
 */
function syncFabioPayable(x: D, saleId: number): D {
  const sale = x.sales.find((item) => item.id === saleId);
  const existing = x.purchases.find((purchase) => purchase.fabioSaleId === saleId);
  const lines = sale && sale.status !== "cancelled" ? sale.items.filter(isFabioItem) : [];
  const total = Math.round(
    lines.reduce((sum, item) => sum + (Number(item.ml) || 0) * (Number(item.unitCost) || 0), 0) * 100,
  ) / 100;
  const paid = Math.max(0, Number(existing?.paid) || 0);
  if (total <= 0) {
    if (!existing) return x;
    if (paid > 0) {
      return {
        ...x,
        purchases: x.purchases.map((purchase) =>
          purchase.id === existing.id
            ? {
                ...purchase,
                total: paid,
                description: /\((venda cancelada|valor zerado)\)$/.test(purchase.description || "")
                  ? purchase.description
                  : `${purchase.description} (${sale && sale.status !== "cancelled" ? "valor zerado" : "venda cancelada"})`,
              }
            : purchase,
        ),
      };
    }
    return { ...x, purchases: x.purchases.filter((purchase) => purchase.id !== existing.id) };
  }
  const fabio =
    x.teamMembers.find((member) => member.role === "partner" && /f[aá]bio/i.test(member.name))?.name || "Fábio";
  const description = `Perfume do Fábio · pedido #${orderNo(sale!.id)} · ${lines
    .map((item) => `${item.fabioPerfume || "perfume"} ${item.ml} ml × ${brl(Number(item.unitCost) || 0)}/ml`)
    .join(" + ")}`;
  const purchase: B = {
    ...(existing || ({} as B)),
    id: existing?.id ?? x.purchases.reduce((max, item) => Math.max(max, item.id), 0) + 1,
    date: sale!.date,
    supplier: fabio,
    type: "Perfume do Fábio",
    description,
    qty: lines.length,
    total,
    payment: "À prazo",
    paid: Math.min(paid, total),
    installments: existing?.installments || [],
    fabioSaleId: saleId,
  };
  return {
    ...x,
    purchases: existing
      ? x.purchases.map((item) => (item.id === existing.id ? purchase : item))
      : [purchase, ...x.purchases],
  };
}

function resolveSaleProduct(
  products: P[],
  typedName: unknown,
  options?: { preferredId?: number; preferApc?: boolean },
) {
  const typed = String(typedName || "").trim();
  if (!typed) return undefined;

  const matches = products.filter(
    (product) => productDisplayName(product) === typed,
  );
  if (!matches.length) return undefined;

  const preferred = options?.preferredId
    ? matches.find((product) => product.id === options.preferredId)
    : undefined;
  if (preferred) return preferred;

  return [...matches].sort((a, b) => {
    if (options?.preferApc) {
      const apcDelta = Number(b.apc > 0) - Number(a.apc > 0);
      if (apcDelta) return apcDelta;
    }

    const stockDelta = Number(b.stock > 0) - Number(a.stock > 0);
    if (stockDelta) return stockDelta;

    // If old and new bottle records have the same display name, use remaining
    // stock from the oldest bottle first. This covers returned/cancelled ml.
    const bottleDelta =
      Math.max(1, Number(a.bottleNumber) || 1) -
      Math.max(1, Number(b.bottleNumber) || 1);
    if (bottleDelta) return bottleDelta;

    const volumeDelta =
      Math.max(0, Number(b.stock) || 0) -
      Math.max(0, Number(a.stock) || 0);
    if (volumeDelta) return volumeDelta;

    return a.id - b.id;
  })[0];
}

function normalizeBottleHistory(
  product: Partial<P>,
  inferredNumber: number,
): BottleHistoryEntry[] {
  const existing = Array.isArray(product.bottleHistory)
    ? product.bottleHistory
        .map((entry) => ({
          number: Math.max(1, Number(entry.number) || 1),
          date: entry.date ? String(entry.date) : undefined,
          purchaseId: entry.purchaseId ? Number(entry.purchaseId) : undefined,
          ml: entry.ml ? Number(entry.ml) : undefined,
          assumedSold: Boolean(entry.assumedSold),
        }))
        .sort((a, b) => a.number - b.number)
    : [];

  const currentNumber = Math.max(1, Math.round(Number(inferredNumber) || 1));
  const highestKnown = Math.max(
    currentNumber,
    ...existing.map((entry) => entry.number),
    1,
  );
  const fallbackMl = [...existing]
    .reverse()
    .map((entry) => Number(entry.ml) || 0)
    .find((ml) => ml > 0);
  const byNumber = new Map(existing.map((entry) => [entry.number, entry]));

  return Array.from({ length: highestKnown }, (_, index) => {
    const number = index + 1;
    const known = byNumber.get(number);
    if (known) return known;
    return {
      number,
      ml: fallbackMl,
      // Uma lacuna anterior ao frasco atual representa um frasco que existiu
      // antes do controle no sistema e já foi encerrado integralmente.
      assumedSold: number < currentNumber,
    };
  });
}

const today = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
};
const dateBR = (value?: string) => {
  if (!value) return "Não informada";
  const [year, month, day] = value.slice(0, 10).split("-");
  return year && month && day ? `${day}/${month}/${year}` : value;
};
const formatCpf = (value: unknown) => {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 11);
  if (!digits) return "";
  if (digits.length <= 3) return digits;
  if (digits.length <= 6)
    return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9)
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
};
const formatClientPhone = (value: unknown) => {
  const raw = String(value || "");
  let digits = raw.replace(/\D/g, "");

  const explicitCountryCode = /^\s*\+?55(?:\D|$)/.test(raw.trim());
  if (
    (explicitCountryCode || (digits.startsWith("55") && digits.length > 11)) &&
    digits.length >= 2
  ) {
    digits = digits.slice(2);
  }

  // Remove o zero de operadora/tronco. Isso também corrige registros que
  // tenham sido salvos com zeros extras pela máscara anterior.
  digits = digits.replace(/^0+/, "").slice(0, 11);
  if (!digits) return "";

  const ddd = digits.slice(0, 2);
  const subscriber = digits.slice(2);
  let local = subscriber;

  if (subscriber.length > 5) {
    const splitAt = subscriber.startsWith("9") ? 5 : 4;
    local = `${subscriber.slice(0, splitAt)}-${subscriber.slice(splitAt)}`;
  }

  return `+55 0${ddd}${subscriber ? ` ${local}` : ""}`;
};
// Iniciais para avatares: ignora parênteses, números e símbolos ("Adalmir (amigo Fábio)" -> "AD").
function nameInitials(name: string) {
  const words = String(name || "")
    .replace(/\([^)]*\)/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}]/gu, ""))
    .filter(Boolean);
  const letters =
    words.length > 1 ? words[0][0] + words[1][0] : (words[0] || "?").slice(0, 2);
  return letters.toUpperCase();
}
const orderNo = (id: number) => String(id).padStart(5, "0");
const BRAZIL_STATES = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT",
  "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO",
  "RR", "SC", "SP", "SE", "TO",
];

type BrazilRegion =
  | "Norte"
  | "Nordeste"
  | "Centro-Oeste"
  | "Sudeste"
  | "Sul"
  | "Não informado";

function brazilRegion(state: unknown): BrazilRegion {
  const uf = String(state || "").trim().toUpperCase();
  if (["AC", "AP", "AM", "PA", "RO", "RR", "TO"].includes(uf)) return "Norte";
  if (["AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"].includes(uf))
    return "Nordeste";
  if (["DF", "GO", "MT", "MS"].includes(uf)) return "Centro-Oeste";
  if (["ES", "MG", "RJ", "SP"].includes(uf)) return "Sudeste";
  if (["PR", "RS", "SC"].includes(uf)) return "Sul";
  return "Não informado";
}

const BRAZIL_REGION_STATES: Record<Exclude<BrazilRegion, "Não informado">, string[]> = {
  Norte: ["AC", "AP", "AM", "PA", "RO", "RR", "TO"],
  Nordeste: ["AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"],
  "Centro-Oeste": ["DF", "GO", "MT", "MS"],
  Sudeste: ["ES", "MG", "RJ", "SP"],
  Sul: ["PR", "RS", "SC"],
};

const REGION_STATE_COLORS = [
  "#7186ff",
  "#54c7d4",
  "#32bf8a",
  "#f2b84b",
  "#8b5cf6",
  "#ef6670",
  "#4ba3ff",
  "#d76de8",
  "#76c85a",
];
const isMarketplaceSale = (sale: V) =>
  sale.channel === "marketplace" || Boolean(sale.marketplace);
const isHistoricalSale = (sale: V) =>
  !sale.sealedResale &&
  (Boolean(sale.historical) ||
    (!isMarketplaceSale(sale) && (sale.items || []).length === 0));
const isInstallmentSale = (sale: V) =>
  sale.payment === "À prazo" ||
  Boolean(sale.dueDate) ||
  Boolean(sale.installments?.length);
const isInstallmentSettled = (sale: V) => {
  const installments = (sale.installments || []).filter(
    (installment) => installment.amount > 0,
  );
  return installments.length
    ? installments.every((installment) => installment.paid)
    : sale.paid >= sale.total;
};
const isSaleSettled = (sale: V) =>
  isInstallmentSale(sale)
    ? isInstallmentSettled(sale)
    : sale.paid >= sale.total;
const marketplacePending = (sale: V) =>
  isMarketplaceSale(sale) && !sale.marketplacePayoutReceived;
const amountDue = (sale: V) =>
  marketplacePending(sale)
    ? Math.max(0, sale.total)
    : Math.max(0, sale.total - sale.paid);
const getPreparationStatus = (sale: V) =>
  sale.preparationStatus ||
  (sale.accumulatingDecants ? "accumulating" : "preparing");
const shippingClass = (method?: string) =>
  (method || "não informado")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z]+/g, "-");
const supplyStockKey = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

type SupplyHealth = {
  status: "critical" | "moderate" | "healthy";
  label: "Crítico" | "Moderado" | "Saudável";
  criticalMax: number;
  moderateMax: number;
};

/** Quantidade física em mãos: lote atual + lotes já comprados que entram na fila. */
function supplyPendingQty(supply: S) {
  return (supply.pendingLots || []).reduce((sum, lot) => sum + Math.max(0, Number(lot.qty) || 0), 0);
}
function supplyOnHand(supply: S) {
  return Math.max(0, Number(supply.stock) || 0) + supplyPendingQty(supply);
}
const formatSupplyQty = (value: number) =>
  value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

/**
 * Ajusta o insumo para uma contagem física total: mantém os lotes da fila (do
 * mais antigo para o mais novo) até onde a contagem cobre e põe o resto no lote atual.
 */
function supplyCountAdjustment(supply: S, total: number) {
  const pending = (supply.pendingLots || []).map((lot) => ({ ...lot, qty: Math.max(0, Number(lot.qty) || 0) }));
  const pendingTotal = pending.reduce((sum, lot) => sum + lot.qty, 0);
  if (total >= pendingTotal) {
    const stock = total - pendingTotal;
    return {
      stock,
      pendingLots: pending,
      activeLotQty: Math.max(stock, Math.max(0, Number(supply.activeLotQty) || 0)),
    };
  }
  // Contagem menor que a fila: o lote atual acabou e a fila é reduzida do lote mais novo.
  let excess = pendingTotal - total;
  const trimmed = [...pending];
  for (let index = trimmed.length - 1; index >= 0 && excess > 0; index--) {
    const used = Math.min(trimmed[index].qty, excess);
    trimmed[index] = { ...trimmed[index], qty: trimmed[index].qty - used };
    excess -= used;
  }
  return {
    stock: 0,
    pendingLots: trimmed.filter((lot) => lot.qty > 0),
    activeLotQty: Math.max(0, Number(supply.activeLotQty) || 0),
  };
}

function supplyHealth(supply: S): SupplyHealth | null {
  const key = supplyStockKey(supply.name);
  let criticalMax: number | null = null;
  let moderateMax: number | null = null;

  if (key.includes("frasco")) {
    criticalMax = 10;
    moderateMax = 35;
  } else if (key.includes("caixa")) {
    criticalMax = 5;
    moderateMax = 30;
  } else if (key.includes("cartadeagradecimento")) {
    criticalMax = 20;
    moderateMax = 100;
  } else if (key.includes("cartaodevisita")) {
    criticalMax = 20;
    moderateMax = 100;
  } else if (key.includes("papeldeseda")) {
    criticalMax = 10;
    moderateMax = 25;
  } else if (key.includes("organza")) {
    criticalMax = 10;
    moderateMax = 30;
  } else if (key.includes("sacoladaf") || key.includes("sacolasdaf")) {
    criticalMax = 10;
    moderateMax = 25;
  } else if (key.includes("envelopeapc")) {
    criticalMax = 5;
    moderateMax = 15;
  } else if (key.includes("envelopedecante")) {
    criticalMax = 20;
    moderateMax = 100;
  }

  if (criticalMax === null || moderateMax === null) return null;
  const stock = supplyOnHand(supply);
  if (stock <= criticalMax)
    return { status: "critical", label: "Crítico", criticalMax, moderateMax };
  if (stock <= moderateMax)
    return { status: "moderate", label: "Moderado", criticalMax, moderateMax };
  return { status: "healthy", label: "Saudável", criticalMax, moderateMax };
}

function supplyDisplayUnit(supply: S) {
  const unit = String(supply.unit || "").trim();
  if (/^unidade/i.test(unit) || supplyHealth(supply)) return "Unidades";
  return unit || "Unidades";
}

function supplyReplenishmentBaseline(supply: S) {
  const key = supplyStockKey(supply.name);

  if (key.includes("frasco")) return 100;
  if (key.includes("caixa")) return 100;
  if (key.includes("cartadeagradecimento")) return 500;
  if (key.includes("cartaodevisita")) return 500;
  if (key.includes("papeldeseda")) return 100;
  if (key.includes("organza")) return 100;
  if (key.includes("sacoladaf") || key.includes("sacolasdaf")) return 100;
  if (key.includes("envelopeapc")) return 50;

  return Math.max(
    supplyOnHand(supply),
    Math.max(0, Number(supply.activeLotQty) || 0),
  );
}

function supplyReplenishmentProgress(supply: S) {
  const current = supplyOnHand(supply);
  const baseline = supplyReplenishmentBaseline(supply);
  if (baseline <= 0) return 0;
  return Math.max(0, Math.min(100, (current / baseline) * 100));
}

function activateNextSupplyLot(supply: S): S {
  let stock = Math.max(0, Number(supply.stock) || 0);
  let cost = Number(supply.cost || 0);
  let activeLotQty = Math.max(
    stock,
    Math.max(0, Number(supply.activeLotQty) || 0),
  );
  let activeLotPurchaseId = supply.activeLotPurchaseId
    ? Number(supply.activeLotPurchaseId)
    : undefined;
  const pendingLots = [...(supply.pendingLots || [])].map((lot) => ({
    ...lot,
    qty: Math.max(0, Number(lot.qty) || 0),
    cost: Math.max(0, Number(lot.cost) || 0),
  }));
  while (stock <= 0 && pendingLots.length) {
    const next = pendingLots.shift()!;
    if (next.qty <= 0) continue;
    stock = next.qty;
    cost = next.cost;
    activeLotQty = next.qty;
    activeLotPurchaseId = next.purchaseId;
  }
  return {
    ...supply,
    stock,
    cost,
    activeLotQty,
    activeLotPurchaseId,
    pendingLots,
  };
}
function consumeSupplyStock(supply: S, quantity: number): S {
  let current = activateNextSupplyLot(supply);
  let stock = current.stock;
  let cost = Number(current.cost || 0);
  let activeLotQty = Math.max(
    stock,
    Math.max(0, Number(current.activeLotQty) || 0),
  );
  let activeLotPurchaseId = current.activeLotPurchaseId;
  const pendingLots = [...(current.pendingLots || [])];
  let remaining = Math.max(0, quantity);
  while (remaining > 0) {
    if (stock <= 0) {
      const next = pendingLots.shift();
      if (!next) break;
      stock = Math.max(0, Number(next.qty) || 0);
      cost = Math.max(0, Number(next.cost) || 0);
      activeLotQty = stock;
      activeLotPurchaseId = next.purchaseId;
      continue;
    }
    const used = Math.min(stock, remaining);
    stock -= used;
    remaining -= used;
  }
  if (stock <= 0) {
    while (pendingLots.length) {
      const next = pendingLots.shift()!;
      if (next.qty <= 0) continue;
      stock = next.qty;
      cost = next.cost;
      activeLotQty = next.qty;
      activeLotPurchaseId = next.purchaseId;
      break;
    }
  }
  return {
    ...current,
    stock,
    cost,
    activeLotQty,
    activeLotPurchaseId,
    pendingLots,
  };
}
function moveSupplyStock(supplies: S[], sale: V, direction: -1 | 1) {
  if (isHistoricalSale(sale)) return supplies;
  const usage = packaging(sale, supplies).lines;
  return supplies.map((supply) => {
    const line = usage.find(
      (item) => supplyStockKey(item.name) === supplyStockKey(supply.name),
    );
    if (!line) return supply;
    const qty = Math.max(0, Number(line.qty) || 0);
    if (direction === -1) return consumeSupplyStock(supply, qty);
    const restoredStock = Math.max(0, supply.stock) + qty;
    return {
      ...supply,
      stock: restoredStock,
      activeLotQty: Math.max(
        restoredStock,
        Math.max(0, Number(supply.activeLotQty) || 0),
      ),
    };
  });
}
const saleCustomer = (sale: V, data: D) =>
  sale.customerName ||
  data.clients.find((client) => client.id === sale.clientId)?.name ||
  "Cliente não informado";
const LOGO =
  "data:image/webp;base64,UklGRlgOAABXRUJQVlA4IEwOAAAQTQCdASpoAf0APpFEn0ulo6Kho3FJ2LASCWNu4IeNgePWGfWvwG9ZytXb8Sl51zd51P9j6lPMA50PmE/mf+f9X7/berP+veoB/T/8d1sHoHfuR1w395yZbzb/ce4j/d2Sn7zZ+e1ngEPB7QL2q+68Q/2S1vSgB4uWjF6v9TQZiTWElilA0cxqUH15xtGkk6KLOi+MBq7jhNYSWKUDRz6+AclVlFnResJLFKBo6f85i8/A1m9vXNda1v6Osiv/Uzz1LPxx7OikAJck4jd/f9LIL+q3NwbfkP0MsobHjjgo9mw/BJFFQZyiCVI+a/FXkUmgesiMacb9SDHRLDuL7mwNVJBmRE3AddK23yJhoDFlEuxtpA3aGf0g7Z3KEUHWF2cFGT4lrbC4ZgC2LabCXJGrmM2Sa665TW1wsxdUwbPWoQZzdj5kIfolokz7db5UxPad1UZdUkI02EuSR/Qso/xQVfTVnzFiJ71pVL2aS2slYKMxPpFhbeMUrfGXMyJJ9Em9GHc6VUozaTRZN/Pfdqp0eK3lrywbEg6APQTIQt4hcsjz7Gac/pcvBBba96pDrfi9j8wD/SfMcWbNjonbkqgCN4mBPCW52CJN9cGi6zfhsdCr3dW26RVhBe0/vOsF3vxeAeqk2Q4C6vD1rjEv6t3ipqmu01O+O6eU1VDymv9z+TSa/P0EToJbJ2s/85BxvkHFJol4y1AnjuCQnRsAw8cCmDoy/vM6bdNTJSH4BQczZ7PmjqANVF1gRvL7IvaqSIleT61wKRQY8ryFLL3KT5ezEV3xgNG9Xvh7JcZosHU5XKBJ2PQ3B+UXPrzjlQk9NCQAAP76SRBO49Yr6JmUoYAAJ0AAGsgAEtMUZnF/jzd/3tQnk8/l+xRSAcD0GPKMJ8VThIm3ckKW+4Irj/l38UnBjc3F6jDxqj9oz/mptOQsJVotBZ4m/f8bwd+Xscp1ss6kaAyTtOKKRWLClfz81ti3Dg50OTMusn5hwxj6+ib6VoYOWEG9pk7ogsYHpFfV+5Qam4qOZrzH/I6GRL8Lw5xiiJZQhRXQFt5wonnIVQRpd45de/2d6U+z4czZ/3MwL0jZXCGdA5HPiJ/7aDepbCXmZI00zkCyvmUjrXaBO5nEprss7NPvBsvHVEIQOE+nuLMvXprL5AIR+QGsJD1fXSOzOaNQXIZvjyj2raOjl8QfAfQwre5ltwRWjC2zjTyFHbM5k3Vg9KQdnrE4UHGqsLmZLCznxFH5o0Ikf+MvP2/CF7MT+rnl7Y2G+O+HQETv2YdMEEgbaCl2JM8SKVNFkfax/qPT0dzjK6NJuZmAtWhe2XgCqL1IpOifVcwPK7sBO9xGaIqQanxbowGghaI8j4Ym39iCHpqusU6sAAFILkONX3kbgwFAuQ1tslAkuxBWXcUtStlrPLJ62/e2jasTX0+AqC8IDy1IyvRsA2ukBdzmmmTI3TIenzRrJRLnNhubByeWk78hWsHbnszHQZRLk5j2jkF9a0MR6HfXW8vzU7Ztt2xvYia9MsDgDzXZu6PD+4vKLEOhLLbcRBcBen8PZ4qujhf/F41nHyoL89C6SNKTSbv2pTxJQPNknTfUS10fy3m7dTZ6f6QcOTTVW8BrHSaLY3moAzCtsbu8hfCjkEwnOMpzosUa97xQo33/NCrHpmenIcujbbdt8JlurninkQprFt6jX7iBywdu/ZD3SF+tfEbCMREq40HS5KGYBLGOHeLQGMmUvDi26NvYcV8Jc+jyNbavfC7K4/FueYI9rjIfjBUfmGHCR7R46ewGdkPyvVkMJmxjPVaxzIYrXzQKkvV8dsLRYFiKQNLbH6WXeOK5wwlrPYzRCvqFju/nASe77sz6Pe6NZ7EIzpIu1fCtcsiIDzNn0d5J75iEBfx0fR67Rto9Rkr2pD+B3JcjS+ox5/qNMTTuYYZKTNbaxrPPVpfnPdFKf+lpJWDUbvjDdj+PcK/C4ov4318R7mW1R6lmdRufTwua5ARePLbupLyBVZMJNamcVnRo4lAtQN4pFPppK/I6D7S8iNoDqz0uLc09qKGaBtusWisqnt+vZANOBszF329G4qqpTyMxSSzqlPTCxG+43klABAgioYy0uNgTe8sSvGqcLmBzb8sh31/ECPamigGn8sVjAXz9Wa9Ag3KzV4PDWJ4Q7sVw5KOC43LoJWlMWNB/bfev9qMQgbvDQdahXnYDHuxdwoNG72tvU/LrtzNHKjZyuQ+UuL9nbdDfm0nJaeQ5PoRdpT9wJ6xl7xrLyhY3aXRJWWtmGLQ3yOCV6ItPsWl8X9DE7r361m230JHapVqJLrjK2dLq4lPu4N9WgK7UiPnpQwutLTtEzm9kwliYq4QKQ2d+jKHD3ALTB5kMbCeTIFGvTiRXAsPXzpyM/0rIZN0hwZ/hCa670HypE4EY5cemxK1G83eKJVr6k5mwHVZ54q0UghqEa4XLjnC29O+34tLXzp4ZmhqjDnFf2beV+H3xYRJbLtz3z00vYSWTgjgxyPfysFM+zB8ClWHirYWw/ie2VJXARk3yGyWevkZW5l5UOTlWQRc4lUVtwo10TsBzRgsTBkIQo23fGYnstZcli1+FA6OIhQVNs/iWW/29DWcaM8BtjXaGS9w2n4/IMwtRFZ2saZkmKBzXRYirp2Dvw3zMl2YZt7Thnqt4uqeNs4KJu2i/tYVWq+y9+Ow+fUHwMYWH/DivSWngrvKmY4XwG/3ew8XRguFGKAp/DoKuwoueXFEus7WJ3JHr9xhpVccMku8zKqoHq9sLPMZV4JhfRnERMDFXyxELZdEs51ZRFXJ0i3hih7htvpJ1g2dN049svBERpuvL08VYJ5nJc7vLvfKlZn7EFuDFRo7IUmJlW0/OvkJB96JEi5B4Ri6TvZUULUdnc9RwB6lHqFnjaEdePeUM71DPyxOmMj6j+CH5sV2/jRsWjVqIJStmofWmLjVg1MlbZhggADpOu6sJChpaLAShKxH1hvonTHZrR28k+xH7j/JLeUVDgUjF0MXUCazk4AvrhyYRv0fjrRMs5ukQWu7PNNZDImkW596ia9exKzSfCSIJZod49StuGJ1/wTDbmdvI3zO0V1J8trwaFNSQTntE8bvao2pa/j5H/cbfsy4Rbe4Hck9kWK0yVs7AgXoDxTvw4gxGrHsvMDQqQCX2zRkgLu8VWLvlTmEcGjbUeebxHsEFIixWxWQ+bWHxbJNFiHzEZwxzb/IyClWCwv3rBQPHWd+EbzXIJRR0pSMZLCs2qSDfhVgiLE+VrdjRFY5/WhpEkd/+roVPOLggneikEMX3aDFuPWzucprvbX1wqWNfn35UzzB51+6DHNBEvRog52ooUP+BcTH6uHlpLPE4w6bY3JWFvL7ujXcOLNu5ipPZ9Yk5bPN/Xrr76x1HXKlhD2XgYfyml0KExfrC14PIiCEgsj5yY7QQv11uH/FcFlu6zOgrVr/9pg/YIPJ3EfevhNI536c4BreZ+eNeOc391OlXt8UGQjOKV7uHHiRDO2ccFKsoI5k9053ZL+8n5DmMDnCgKmKOlf12CgBilqE0nudRMAOUG0g0LAtPGFVpxWUum5wkhNgCd8reErBkmEhRa98gVzmqC4Mfen88alD9ZznufXDYxEIDQcrWZnJxqJ33RjWPcmbKEeg3CuHslbK794Q/1zOr1uiyebQzUyS4ksb0CdfAQYdJCqN4IYvN+CIgxtHzd5KN/XeDVcI0y6maOlxJhm7k9KBX3ngaj+O3epnMQFAPSaJvGfLtCDI8R/r7vIkzzOjT1rs//AaHbx25nx3l89jT/p13c3vR+d7p7ux0dLwwUEPpPJs+cVDYjVobEWgWo/FMwU+E+e945vE7nUqlBX4c44TcAp1XjJcfGeaQ1HP/Dc1hjr30PdwhoTVP086ScpWbdymsSpbJQF8eudMhZWeXy/X+nVlO//+DLgY7MOLdzB4KZzAaWDSx+0TlMSQXShqeWDV0iO1bMWWOfjVDV31PCkXcq4GfvbFLKFtujo6mpVhceZ5OuCFXuDbmVQPxLBDom2cLxSN2dWL3nAqpMgcKRZYGqeVkUVqqoAwHQj5Gy3GL8IW9cFCL+7HoXaDquap1AS7rwtowJ1wcCTuq7vEH7f65How0umPeK8mbFliAAeqb39+xdQiTHPD/scIC5C17R+qVUkXkeU0FRsaXRE7Hq1RJ2HM0l09PwXdyKnvFdAyhLr3oG7U6eNtE+sFNRxIkyChaFSn1wMDXmO2gm5xBcIwh6q4XCHWlXM94YylMvrmQIA6PC6ZsSHkROCn/LNJV0SFySAYv6TWYZouy76C312Q9oz886ukNaOKC7foy++R4bLq4JThOrU0TtpEcAGAmaLrpZAager9ozTeAtx7TBdkJG8oV5tl2+gcjH3o/2HbErTWP0mUAqToPXmD0npr58v/i1xX5u3xkJA0aanmH5yN553gupj37ridofa4g4MgjcWsm0S1LzobJNvFh5KvHPlcMT+8w/9JAItFw4Vu5X7TN2M1sHhDP9PzQyF/196Qk6IjX7yMRYIBjf70n0CCLCmwjQHUeXbRIjxDVQY65c2v8X4ODk5fOiMF1tF9HTpF6yCb0Z8cEP87zyI+o5oqpDdMGfAUlrm9SzxPQYokxng041B5/2fh3RSwDjU8zOqNZuzPYByguz5M7rfoil8HQb4vXoEIshx+5WfuQgRoUDh/ruELzYHZqpQ39BtDbqL3e3NTzrQwGDd8itLU97IzmTw3LoyG8zftrgdKo1zMYxIPRTyuawYa6NdEmDUc5lEyHvb3khGoI2KP7QyohhQsz5EzU8CYpEL3OIoJ/GrDLMjaCRUPmpO9rEjN454ARdgPvELwdi4QCcOHAAAIRAVKAB++gAL1XAAHRNvqpB83ywAA=";
// Logo recortado no conteúdo (sem bordas pretas sobrando) para caber inteiro no menu.
const SIDEBAR_LOGO = `${import.meta.env.BASE_URL}daf-logo.webp`;
const nav = [
  ["dashboard", "Visão geral", LayoutDashboard],
  ["sales", "Vendas", ShoppingBag],
  ["prepare", "Pedidos para preparar", ClipboardCheck],
  ["shipping", "Envios", Truck],
  ["purchases", "Compras", ShoppingCart],
  ["stock", "Estoque", Box],
  ["registrations", "Cadastros", Users],
  ["finance", "Financeiro", Wallet],
  ["achievements", "Conquistas", Trophy],
  ["settings", "Configurações", Settings],
  ["crm", "Integração CRM", Cloud],
] as const;

export default function App() {
  const [session, setSession] = useState<Session | null>(null),
    [authLoading, setAuthLoading] = useState(true);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthLoading(false);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => subscription.unsubscribe();
  }, []);
  if (!isSupabaseConfigured) return <SetupRequired />;
  if (authLoading)
    return (
      <div className="authPage">
        <div className="authCard">
          <Cloud />
          <h1>Conectando ao Supabase...</h1>
        </div>
      </div>
    );
  if (!session) return <Auth />;
  return <System key={session.user.id} session={session} />;
}

function System({ session }: { session: Session }) {
  const [data, setDataState] = useState<D>(() => normalizeData(blank)),
    [ready, setReady] = useState(false),
    [sync, setSync] = useState<"loading" | "saved" | "error">("loading");
  const writer = useRef<FabioStateWriter | null>(null);
  const saveVersion = useRef(0);
  const lastSynced = useRef("");
  const dataRef = useRef(data);
  dataRef.current = data;
  const blocked = useRef(false);
  const mounted = useRef(true);
  const [saveNotice, setSaveNotice] = useState("");
  const recovery = useRef<LocalRecovery | null>(null);
  const recoveredDrafts = useRef<unknown[]>([]);
  const [editingBlocked, setEditingBlocked] = useState(true);
  function blockEditing(message: string) {
    blocked.current = true; setEditingBlocked(true); setSaveNotice(message);
  }
  // Durante a aprovação de um pedido do CRM nenhuma edição local é aceita: a venda
  // aprovada é gravada sobre a revisão atual e uma edição paralela a apagaria.
  const crmApproving = useRef(false);
  function setData(update: D | ((current: D) => D)) {
    if (blocked.current || !ready || !recovery.current || !writer.current) return;
    if (crmApproving.current) return;
    const next = withRegisteredBottleSizes(
      newIdentities(typeof update === "function" ? update(dataRef.current) : update, dataRef.current),
    );
    dataRef.current = next;
    saveVersion.current++;
    try { recovery.current.preserve(next, writer.current.snapshot.revision); }
    catch { blockEditing("O rascunho está apenas na memória: o armazenamento local falhou. Exporte-o antes de fechar e carregue o estado salvo para continuar."); setDataState(next); return; }
    setDataState(next);
  }
  function fallbackCatalog(persisted: D) {
    return catalogSnapshotPayload(
      catalogItemsFromProducts(
        persisted.products,
        persisted.catalogSettings?.manualImages,
      ),
      persisted.catalogSettings,
    );
  }
  async function buildCatalog(persisted: D, signal?: AbortSignal) {
    const items = await enrichCatalogItemsWithImages(
      catalogItemsFromProducts(
        persisted.products,
        persisted.catalogSettings?.manualImages,
      ),
      signal,
      persisted.catalogSettings?.productOrder === "mostRated",
    );
    return catalogSnapshotPayload(items, persisted.catalogSettings);
  }
  function reconcilePublicCatalog(current: FabioStateWriter) {
    void current.publish().then((result) => {
      if (!mounted.current || result.status === "published") return;
      notify(
        result.status === "stale"
          ? "O catálogo aguarda a revisão atual e será reconciliado na próxima gravação."
          : "Não foi possível atualizar o catálogo público. Os dados da gestão continuam salvos.",
      );
    });
  }
  function exportDraft() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({format:"daf-recovery-export-v1",userId:session.user.id,currentDraft:dataRef.current,pendingDrafts:recoveredDrafts.current}, null, 2)], {type:"application/json"}));
    const link = document.createElement("a"); link.href = url; link.download = "DAF-rascunho-nao-salvo.json"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  /**
   * Conflito de revisão: alguém gravou no banco depois da última leitura desta tela.
   * Lê o estado atual e junta as edições locais com as de lá (state-merge.ts). Só
   * quando as duas partes mexeram no mesmo dado é que a edição fica bloqueada e o
   * botão "Carregar estado salvo" continua necessário.
   */
  const merging = useRef(false);
  const recentMerges = useRef<number[]>([]);
  async function mergeAfterConflict() {
    if (merging.current) return;
    merging.current = true;
    const conflict = (detail: string) => {
      blockEditing(
        `Outra sessão alterou ${detail} ao mesmo tempo que você. Este rascunho não foi salvo. Exporte-o e carregue o estado salvo.`,
      );
      setSync("error");
    };
    try {
      const current = writer.current;
      const now = Date.now();
      recentMerges.current = recentMerges.current.filter((time: number) => now - time < 60000);
      if (!current || recentMerges.current.length >= 5) return conflict("os dados várias vezes seguidas");
      const remote = await readState(supabase);
      if (!mounted.current || current !== writer.current) return;
      if (remote.data === null || !remote.identitiesReady) return conflict("os dados");
      const remoteNormalized = normalizeData(remote.data);
      const result = mergeConcurrentState(JSON.parse(lastSynced.current), dataRef.current, remoteNormalized);
      if (!result.ok) {
        const [, kind, id] = /^(\w+)(?:\[([^\]]+)\])?/.exec(result.reason) || [];
        const label: Record<string, string> = {
          products: `o mesmo perfume${id ? ` (${dataRef.current.products.find((item: P) => String(item.id) === id)?.name || "#" + id})` : ""}`,
          sales: `a mesma venda${id ? ` (pedido #${orderNo(Number(id))})` : ""}`,
          clients: "o mesmo cliente",
          purchases: "a mesma compra ou conta a pagar",
          supplies: "o mesmo insumo",
        };
        return conflict(label[kind] || "a mesma configuração");
      }
      recentMerges.current.push(now);
      current.snapshot = remote;
      current.blocked = false;
      lastSynced.current = JSON.stringify(remoteNormalized);
      const merged = result.data as D;
      dataRef.current = merged;
      saveVersion.current++;
      try { recovery.current?.preserve(merged, remote.revision); } catch { /* o rascunho segue em memória e será gravado */ }
      setDataState(merged);
      setSync(result.changed ? "loading" : "saved");
      if (result.changed) notify("Havia alterações mais novas no banco. As suas foram juntadas a elas e estão sendo salvas.");
    } catch {
      conflict("os dados");
    } finally {
      merging.current = false;
    }
  }
  async function loadCurrent() {
    if (!(await askConfirm("Carregar o estado salvo descarta este rascunho local. Exporte-o antes se precisar preservá-lo. Continuar?"))) return;
    const version = saveVersion.current;
    try {
      if (writer.current?.pending) throw Error("Aguarde a gravação em andamento.");
      const current = await FabioStateWriter.open(supabase, buildCatalog, fallbackCatalog);
      if (!mounted.current || version !== saveVersion.current) { current.dispose(); return; }
      writer.current?.dispose(); writer.current = current;
      let normalized = normalizeData(current.snapshot.data);
      if (current.snapshot.identitiesReady &&
          Number(current.snapshot.data?.hacivatBottleCorrectionVersion || 0) < 1 &&
          normalized.hacivatBottleCorrectionVersion === 1) {
        const migrated = await current.save(normalized);
        normalized = normalizeData(migrated.saved.data);
      }
      reconcilePublicCatalog(current);
      lastSynced.current = JSON.stringify(normalized);
      // The user explicitly chose the confirmed server state, so discard the
      // pending recovery records that caused this warning instead of leaving
      // orphan records to trigger the same banner on the next visit.
      recovery.current ||= new LocalRecovery(session.user.id);
      recovery.current.clearAll();
      recoveredDrafts.current = [];
      blocked.current = !current.snapshot.identitiesReady;
      setEditingBlocked(blocked.current);
      setSaveNotice(blocked.current ? "A adoção de UUIDs precisa ser concluída antes de salvar." : "");
      setDataState(normalized); setReady(true); setSync(blocked.current ? "error" : "saved");
    } catch(error) { blockEditing(error instanceof Error ? error.message : "Não foi possível carregar o estado salvo."); setSync("error"); }
  }
  const [page, setPage] = useState("dashboard"),
    [theme, setTheme] = useState<"dark" | "light">(() => {
      if (typeof window === "undefined") return "dark";
      const stored = optionalLocalGet("daf-theme");
      if (stored === "light" || stored === "dark") return stored;
      return window.matchMedia?.("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark";
    }),
    [modal, setModal] = useState<Modal>(null),
    [history, setHistory] = useState(0),
    [supplierHistory, setSupplierHistory] = useState(""),
    [toast, setToast] = useState("");
  const modalRef = useRef(modal); modalRef.current = modal;
  const [saleTypeChooserOpen, setSaleTypeChooserOpen] = useState(false);
  // Só um submenu aberto por vez: abrir outro fecha o que estava aberto.
  const [openNavGroup, setOpenNavGroup] = useState<
    "stock" | "registrations" | "finance" | "shipping" | null
  >(null);
  const toggleNavGroup = (group: "stock" | "registrations" | "finance" | "shipping") =>
    setOpenNavGroup((current) => (current === group ? null : group));
  const stockMenuOpen = openNavGroup === "stock";
  const registrationsMenuOpen = openNavGroup === "registrations";
  const financeMenuOpen = openNavGroup === "finance";
  const shippingMenuOpen = openNavGroup === "shipping";
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [localUi, setLocalUi] = useState<LocalUiSettings>(() =>
    readLocalUiSettings(),
  );
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    optionalLocalSet("daf-theme", theme);
  }, [theme]);
  useEffect(() => {
    const palette =
      theme === "dark" ? localUi.darkPalette : localUi.lightPalette;
    const root = document.documentElement;
    const variables: Record<string, string> = {
      "--bg": palette.background,
      "--panel": palette.panel,
      "--panel-2": palette.panel2,
      "--panel-3": palette.panel3,
      "--sidebar": palette.sidebar,
      "--input": palette.input,
      "--hover": palette.hover,
      "--line": palette.line,
      "--line-strong": palette.lineStrong,
      "--text": palette.text,
      "--muted": palette.muted,
      "--accent": palette.accent,
      "--accent-strong": palette.accentStrong,
      "--gold": palette.gold,
      "--success": palette.success,
      "--warning": palette.warning,
      "--danger": palette.danger,
      "--cyan": palette.cyan,
      "--health-critical": palette.healthCritical,
      "--health-moderate": palette.healthModerate,
      "--health-healthy": palette.healthHealthy,
      "--chart-payment-pix": palette.paymentPix,
      "--chart-payment-card": palette.paymentCard,
      "--chart-payment-installment": palette.paymentInstallment,
      "--chart-payment-marketplace": palette.paymentMarketplace,
      "--chart-order-direct": palette.orderDirect,
      "--chart-order-tiktok": palette.orderTiktok,
      "--chart-order-shopee": palette.orderShopee,
      "--chart-order-cancelled": palette.orderCancelled,
      "--chart-category-niche": palette.categoryNiche,
      "--chart-category-arabic": palette.categoryArabic,
      "--chart-category-designer": palette.categoryDesigner,
      "--accent-soft": `color-mix(in srgb, ${palette.accent} 16%, transparent)`,
      "--success-soft": `color-mix(in srgb, ${palette.success} 10%, transparent)`,
      "--danger-soft": `color-mix(in srgb, ${palette.danger} 10%, transparent)`,
      "--menu-zoom": String(localUi.menuZoom / 100),
      "--sidebar-width": `${Math.round(236 * (localUi.menuZoom / 100))}px`,
    };
    Object.entries(variables).forEach(([key, value]) =>
      root.style.setProperty(key, value),
    );
    optionalLocalSet("daf-ui-settings", JSON.stringify(localUi));
    document.title = "Gestão | DAF Splits";
  }, [localUi, theme]);
  useEffect(() => {
    setMobileNavOpen(false);
  }, [page]);
  useEffect(() => {
    if (!mobileNavOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobileNavOpen]);

  function notify(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }
  // Pedidos do CRM: undefined = carregando; null = migração ainda não aplicada no banco.
  const [crmOrders, setCrmOrders] = useState<CrmOrdersSnapshot | null | undefined>(undefined);
  const [clientInsightsOpen, setClientInsightsOpen] = useState(false);
  const [sealedResale, setSealedResale] = useState<{ id?: number } | null>(null);
  // Vendas de perfume lacrado abrem o próprio formulário (sem itens de decante).
  const editSale = (id: number) =>
    data.sales.find((sale) => sale.id === id)?.sealedResale
      ? setSealedResale({ id })
      : setModal({ type: "sale", id });
  const crmOrdersMissing = useRef(false);
  async function refreshCrmOrders() {
    try {
      const result = await listOrderRequests(supabase);
      crmOrdersMissing.current = result === null;
      if (mounted.current) setCrmOrders(result);
    } catch {
      /* Mantém a última lista; a próxima consulta tenta de novo. */
    }
  }
  useEffect(() => {
    if (!ready) return;
    void refreshCrmOrders();
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks++;
      // Sem a função no banco, consulta só a cada 5 minutos.
      if (crmOrdersMissing.current && ticks % 15) return;
      void refreshCrmOrders();
    }, 20000);
    const onFocus = () => void refreshCrmOrders();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [ready]);
  async function approveCrmOrder(order: CrmOrderRequest, edits: CrmApprovalEdits) {
    const current = writer.current;
    if (!current || blocked.current) throw Error("EDITING_BLOCKED");
    if (current.pending || JSON.stringify(dataRef.current) !== lastSynced.current)
      throw Error("UNSAVED_CHANGES");
    const base = dataRef.current;
    const { next, saleExternalId } = buildSaleFromCrmOrder(base, order, edits);
    crmApproving.current = true;
    saveVersion.current++;
    setSync("loading");
    try {
      const { saved, publication } = await current.approveOrder(
        newIdentities(next, base),
        order.id,
        saleExternalId,
      );
      const normalized = normalizeData(saved.data);
      lastSynced.current = JSON.stringify(normalized);
      dataRef.current = normalized;
      if (mounted.current) {
        setDataState(normalized);
        setSync("saved");
        setSaveNotice("");
      }
      try { recovery.current?.clear(); } catch { /* A venda já está confirmada no banco. */ }
      void publication?.then((result) => {
        if (!mounted.current || result.status === "published") return;
        notify("Venda aprovada, mas o catálogo público será atualizado na próxima gravação.");
      });
    } catch (error) {
      if (mounted.current) {
        if (error instanceof StateConflict) {
          blockEditing("Outra sessão alterou os dados. O pedido não foi aprovado. Carregue a revisão atual e tente de novo.");
          setSync("error");
        } else {
          setSync(blocked.current ? "error" : "saved");
        }
      }
      throw error;
    } finally {
      crmApproving.current = false;
      void refreshCrmOrders();
    }
  }
  async function rejectCrmOrder(order: CrmOrderRequest, reason: string) {
    try {
      await rejectOrderRequest(supabase, order.id, reason);
    } finally {
      void refreshCrmOrders();
    }
  }
  useEffect(() => {
    let active = true;
    mounted.current = true;
    (async () => {
      try {
        const current = await FabioStateWriter.open(supabase, buildCatalog, fallbackCatalog);
        if (!active) { current.dispose(); return; }
        writer.current = current;
        recovery.current = new LocalRecovery(session.user.id);
        let normalized = normalizeData(current.snapshot.data);
        const allPending = recovery.current.list();
        const normalizedServer = JSON.stringify(normalized);
        const pending = allPending.filter((record) => {
          try {
            const isAlreadyConfirmed =
              JSON.stringify(normalizeData(record.draft)) === normalizedServer;
            if (isAlreadyConfirmed) recovery.current?.remove(record);
            return !isAlreadyConfirmed;
          } catch {
            return true;
          }
        });
        recoveredDrafts.current = pending;
        if (
          !pending.length &&
          Number(current.snapshot.data?.hacivatBottleCorrectionVersion || 0) < 1 &&
          normalized.hacivatBottleCorrectionVersion === 1 &&
          current.snapshot.identitiesReady
        ) {
          const migrated = await current.save(normalized);
          normalized = normalizeData(migrated.saved.data);
        }
        reconcilePublicCatalog(current);
        lastSynced.current = JSON.stringify(normalized);
        blocked.current = pending.length > 0 || !current.snapshot.identitiesReady;
        setEditingBlocked(blocked.current);
        // Never replay a recovered draft or silently rebase it over a different revision.
        setDataState(pending.length ? normalizeData(pending[0].draft) : normalized);
        setSaveNotice(pending.length ? "Há rascunhos locais pendentes deste usuário. Exporte-os e carregue o estado salvo antes de continuar."
          : blocked.current ? "A adoção de UUIDs precisa ser concluída antes de salvar." : "");
        setReady(true); setSync(blocked.current ? "error" : "saved");
      } catch {
        if (active) { blockEditing(writer.current ? "Estado confirmado no banco. A recuperação local está indisponível; a edição está bloqueada. Exporte os rascunhos e tente carregar o estado salvo." : "Não foi possível confirmar o estado salvo. A edição está bloqueada; tente carregar o estado salvo antes de continuar."); setSync("error"); }
      }
    })();
    // Busca a revisão mais recente do banco quando esta tela está parada (sem
    // edição pendente). Roda a cada 5 s e também ao voltar para a aba/janela,
    // porque o navegador desacelera os temporizadores de abas em segundo plano.
    const pollRemote = async () => {
      const current = writer.current, version = saveVersion.current;
      if (!current || current.pending || modalRef.current || blocked.current || JSON.stringify(dataRef.current) !== lastSynced.current) return;
      try {
        const remote = await readState(supabase);
        if (!active || modalRef.current || blocked.current || current !== writer.current || current.pending || version !== saveVersion.current || remote.data === null) return;
        if (remote.revision === current.snapshot.revision) return;
        current.snapshot = remote;
        const normalized = normalizeData(remote.data);
        lastSynced.current = JSON.stringify(normalized);
        setDataState(normalized);
        blocked.current = !remote.identitiesReady;
        if (blocked.current) { setEditingBlocked(true); setSaveNotice("A adoção de UUIDs precisa ser concluída antes de salvar."); setSync("error"); }
      } catch { /* An idle read never acknowledges or retries a write. */ }
    };
    const timer = window.setInterval(() => void pollRemote(), 5000);
    const onVisible = () => { if (document.visibilityState === "visible") void pollRemote(); };
    const onFocus = () => void pollRemote();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    return () => {
      active = false; mounted.current = false; window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      writer.current?.dispose(); writer.current = null;
    };
  }, [session.user.id]);
  useEffect(() => {
    if (!ready) return;
    const serialized = JSON.stringify(data);
    if (serialized === lastSynced.current || blocked.current || !writer.current) return;
    const version = saveVersion.current;
    setSync("loading");
    writer.current.save(data).then(({saved, publication}) => {
      if (!mounted.current) return;
      const normalized = normalizeData(saved.data);
      lastSynced.current = JSON.stringify(normalized);
      void publication?.then((result) => {
        if (!mounted.current || result.status === "published") return;
        notify(
          result.status === "stale"
            ? "Dados salvos. O catálogo será reconciliado na próxima gravação da revisão atual."
            : "Dados salvos, mas o catálogo público não pôde ser atualizado.",
        );
      });
      if (version === saveVersion.current) {
        // A browser cache failure cannot invalidate an acknowledged database commit.
        setDataState(normalized); setSync("saved"); setSaveNotice("");
        try { recovery.current?.clear(); }
        catch { blockEditing("Gravação confirmada no banco. A recuperação local falhou; novas edições estão bloqueadas. Exporte e carregue o estado salvo."); }
      }
    }).catch(error => {
      if (!mounted.current) return;
      // Outra sessão (ou o CRM/Nuvemshop) gravou antes: tenta juntar as duas alterações.
      if (error instanceof StateConflict) { void mergeAfterConflict(); return; }
      blockEditing("Não foi possível confirmar esta gravação. Não haverá repetição automática. Exporte o rascunho e confira o estado salvo antes de continuar.");
      setSync("error");
    });
  }, [data, ready, session.user.id]);
  const totals = useMemo(
    () =>
      data.sales
        .filter(
          (s) =>
            s.status !== "cancelled" &&
            !isNoCost(s) &&
            !isHistoricalSale(s),
        )
        .reduce(
          (a, s) => ({ gross: a.gross + s.total, paid: a.paid + s.paid }),
          { gross: 0, paid: 0 },
        ),
    [data.sales],
  );
  const crmPendingCount = (crmOrders?.requests || []).filter(
    (order) => order.status === "pending" && new Date(order.expiresAt).getTime() > Date.now(),
  ).length;
  const navAlerts: Record<string, number> = {
    // Pedidos do CRM ficam dentro de Vendas: o contador aparece no item Vendas.
    sales: crmPendingCount,
    receivables: data.sales.filter(
      (s) =>
        s.status !== "cancelled" &&
        !isNoCost(s) &&
        !isMarketplaceSale(s) &&
        s.paid < s.total,
    ).length,
    payables: data.purchases.filter(
      (purchase) =>
        purchase.payment === "À prazo" &&
        Math.max(0, Number(purchase.paid) || 0) < Math.max(0, Number(purchase.total) || 0),
    ).length,
    prepare: data.sales.filter(
      (sale) =>
        sale.status !== "cancelled" &&
        !sale.prepared &&
        !isHistoricalSale(sale),
    ).length,
    shipping: data.sales.filter(
      (sale) =>
        sale.status !== "cancelled" &&
        sale.prepared &&
        !sale.sent &&
        !isHistoricalSale(sale),
    ).length,
  };
  const receivableDueAlert = (() => {
  const currentDate = today();
  let dueToday = false;
  let overdue = false;
  for (const sale of data.sales) {
    if (
      sale.status === "cancelled" ||
      isNoCost(sale) ||
      isMarketplaceSale(sale) ||
      sale.paid >= sale.total
    )
      continue;
    if (sale.installments?.length) {
      const scheduleTotal = sale.installments.reduce(
        (sum, installment) =>
          sum + Math.max(0, Number(installment.amount) || 0),
        0,
      );
      const paidTowardSchedule = Math.max(
        0,
        sale.paid - Math.max(0, sale.total - scheduleTotal),
      );
      let accumulated = 0;
      for (const installment of sale.installments) {
        accumulated += Math.max(
          0,
          Number(installment.amount) || 0,
        );
        const settled =
          Boolean(installment.paid) ||
          accumulated <= paidTowardSchedule + 0.01;
        if (settled || !installment.date) continue;
        if (installment.date < currentDate) overdue = true;
        else if (installment.date === currentDate) dueToday = true;
      }
    } else if (sale.dueDate) {
      if (sale.dueDate < currentDate) overdue = true;
      else if (sale.dueDate === currentDate) dueToday = true;
    }
  }
  return overdue ? "overdue" : dueToday ? "today" : null;
})();
const pendingPerfumeCount = pendingPerfumePurchases(data).length;
const action =
  page === "sales"
      ? ["Nova venda", "sale"]
      : page === "purchases"
        ? ["Nova compra/despesa", "purchase"]
        : page === "clients"
          ? ["Novo cliente", "client"]
          : page === "suppliers"
            ? ["Novo fornecedor", "supplier"]
            : page === "receivables"
            ? ["Cadastrar venda antiga", "oldSale"]
            : null;
  const stockSectionActive =
    page === "stock" || page === "stock-supplies" || page === "stock-catalog";
  const registrationsSectionActive =
    page === "clients" || page === "suppliers" || page === "brands" || page === "team";
  const financeSectionActive =
    page === "finance" ||
    page === "receivables" ||
    page === "payables" ||
    page === "finance-pricing";
  const shippingSectionActive =
    page === "shipping" || page === "shipping-mandabem";
  const orderedNav = [...nav].sort((a, b) => {
    const aIndex = localUi.menuOrder.indexOf(a[0]);
    const bIndex = localUi.menuOrder.indexOf(b[0]);
    return (
      (aIndex === -1 ? Number.MAX_SAFE_INTEGER : aIndex) -
      (bIndex === -1 ? Number.MAX_SAFE_INTEGER : bIndex)
    );
  });
  const pageTitle =
    page === "stock"
      ? "Estoque de perfumes"
      : page === "stock-supplies"
        ? "Estoque de insumos"
        : page === "stock-catalog"
        ? "Catálogo"
        : page === "clients"
            ? "Clientes"
            : page === "suppliers"
              ? "Fornecedores"
              : page === "brands"
                ? "Marcas"
                : page === "team"
                  ? "Sócios/Funcionários"
                  : page === "receivables"
            ? "Vendas a receber"
            : page === "payables"
              ? "Compras a pagar"
            : page === "finance-pricing"
              ? "Precificação"
              : page === "shipping-mandabem"
              ? "MandaBem"
              : page === "crm-orders"
              ? "Pedidos para aprovar"
              : nav.find((item) => item[0] === page)?.[1] || "Painel";
  if (!ready)
    return (
      <div className="authPage">
        <div className="authCard">
          <Cloud />
          <h1>{sync === "error" ? "Edição bloqueada" : "Carregando seus dados..."}</h1>
          {sync === "error" && <><p role="alert">{saveNotice}</p><button onClick={exportDraft}>Exportar rascunho</button><button onClick={loadCurrent}>Carregar estado salvo</button><button onClick={() => supabase.auth.signOut()}>Sair</button></>}
        </div>
      </div>
    );
  return (
    <CrmReservedContext.Provider value={crmOrders?.reserved || EMPTY_RESERVED}>
    <div className="shell">
      {mobileNavOpen ? (
        <button
          type="button"
          className="mobileNavBackdrop"
          aria-label="Fechar menu"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}
      <aside className={mobileNavOpen ? "mobileOpen" : ""}>
        <div className="mobileNavHead">
          <img className="sidebarLogo" src={SIDEBAR_LOGO} alt={localUi.appName} />
          <button
            type="button"
            className="mobileNavClose"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Fechar menu"
          >
            <X />
          </button>
        </div>
        <nav>
          {orderedNav.map(([id, label, Icon]) => {
            if (id === "stock") {
              return (
                <div className="stockNavGroup" key={id}>
                  <button
                    className={stockSectionActive ? "on stockParent" : "stockParent"}
                    onClick={() => toggleNavGroup("stock")}
                    aria-expanded={stockMenuOpen}
                  >
                    <Icon />
                    {label}
                    <ChevronDown
                      className={"stockNavChevron" + (stockMenuOpen ? " open" : "")}
                    />
                  </button>
                  {stockMenuOpen ? (
                    <div className="stockSubnav">
                      <button
                        className={page === "stock" ? "on" : ""}
                        onClick={() => setPage("stock")}
                      >
                        Perfumes
                      </button>
                      <button
                        className={page === "stock-supplies" ? "on" : ""}
                        onClick={() => setPage("stock-supplies")}
                      >
                        Insumos
                      </button>
                      <button
                        className={page === "stock-catalog" ? "on" : ""}
                        onClick={() => setPage("stock-catalog")}
                      >
                        Catálogo
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            }

            if (id === "registrations") {
              return (
                <div className="stockNavGroup registrationsNavGroup" key={id}>
                  <button
                    className={
                      registrationsSectionActive ? "on stockParent" : "stockParent"
                    }
                    onClick={() =>
                      toggleNavGroup("registrations")
                    }
                    aria-expanded={registrationsMenuOpen}
                  >
                    <Icon />
                    {label}
                    <ChevronDown
                      className={
                        "stockNavChevron" +
                        (registrationsMenuOpen ? " open" : "")
                      }
                    />
                  </button>
                  {registrationsMenuOpen ? (
                    <div className="stockSubnav">
                      <button
                        className={page === "clients" ? "on" : ""}
                        onClick={() => setPage("clients")}
                      >
                        Clientes
                      </button>
                      <button
                        className={page === "suppliers" ? "on" : ""}
                        onClick={() => setPage("suppliers")}
                      >
                        Fornecedores
                      </button>
                      <button
                        className={page === "team" ? "on" : ""}
                        onClick={() => setPage("team")}
                      >
                        Sócios/Funcionários
                      </button>
                      <button
                        className={page === "brands" ? "on" : ""}
                        onClick={() => setPage("brands")}
                      >
                        Marcas
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            }

            if (id === "shipping") {
              return (
                <div className="stockNavGroup shippingNavGroup" key={id}>
                  <button
                    className={
                      shippingSectionActive ? "on stockParent" : "stockParent"
                    }
                    onClick={() => toggleNavGroup("shipping")}
                    aria-expanded={shippingMenuOpen}
                  >
                    <Icon />
                    {label}
                    {navAlerts.shipping ? (
                      <span className="navAlertGroup">
                        <span
                          className="navAlert"
                          aria-label={String(navAlerts.shipping) + " pendente(s)"}
                        >
                          {navAlerts.shipping}
                        </span>
                      </span>
                    ) : null}
                    <ChevronDown
                      className={
                        "stockNavChevron" + (shippingMenuOpen ? " open" : "")
                      }
                    />
                  </button>
                  {shippingMenuOpen ? (
                    <div className="stockSubnav">
                      <button
                        className={page === "shipping" ? "on" : ""}
                        onClick={() => setPage("shipping")}
                      >
                        Controle de envios
                        {navAlerts.shipping ? (
                          <span className="subnavCount">
                            {navAlerts.shipping}
                          </span>
                        ) : null}
                      </button>
                      <button
                        className={page === "shipping-mandabem" ? "on" : ""}
                        onClick={() => setPage("shipping-mandabem")}
                      >
                        MandaBem
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            }

            if (id === "finance") {
              return (
                <div className="stockNavGroup financeNavGroup" key={id}>
                  <button
                    className={financeSectionActive ? "on stockParent" : "stockParent"}
                    onClick={() => toggleNavGroup("finance")}
                    aria-expanded={financeMenuOpen}
                  >
                    <Icon />
                    {label}
                    {navAlerts.receivables || navAlerts.payables || receivableDueAlert ? (
                      <span className="navAlertGroup">
                        {receivableDueAlert ? (
                          <span
                            className={"receivableDueAlert " + receivableDueAlert}
                            aria-label={
                              receivableDueAlert === "overdue"
                                ? "Há parcela atrasada"
                                : "Há parcela vencendo hoje"
                            }
                          />
                        ) : null}
                        {navAlerts.receivables || navAlerts.payables ? (
                          <span className="navAlert">
                            {navAlerts.receivables + navAlerts.payables}
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                    <ChevronDown
                      className={"stockNavChevron" + (financeMenuOpen ? " open" : "")}
                    />
                  </button>
                  {financeMenuOpen ? (
                    <div className="stockSubnav">
                      <button
                        className={page === "finance" ? "on" : ""}
                        onClick={() => setPage("finance")}
                      >
                        Resumo financeiro
                      </button>
                      <button
                        className={page === "receivables" ? "on" : ""}
                        onClick={() => setPage("receivables")}
                      >
                        Vendas a receber
                        {navAlerts.receivables ? (
                          <span className="subnavCount">{navAlerts.receivables}</span>
                        ) : null}
                      </button>
                      <button
                        className={page === "payables" ? "on" : ""}
                        onClick={() => setPage("payables")}
                      >
                        Compras a pagar
                        {navAlerts.payables ? (
                          <span className="subnavCount">{navAlerts.payables}</span>
                        ) : null}
                      </button>
                      <button
                        className={page === "finance-pricing" ? "on" : ""}
                        onClick={() => setPage("finance-pricing")}
                      >
                        Precificação
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            }

            return (
              <button
                key={id}
                className={page === id || (id === "sales" && page === "crm-orders") ? "on" : ""}
                onClick={() => setPage(id)}
              >
                <Icon />
                {label}
                {navAlerts[id] ? (
                  <span className="navAlertGroup">
                    <span
                      className="navAlert"
                      aria-label={String(navAlerts[id]) + " pendente(s)"}
                    >
                      {navAlerts[id]}
                    </span>
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
        <div className={"sync " + sync}>
          {sync === "error" ? <CloudOff /> : <Cloud />}
          {sync === "saved"
            ? "Dados sincronizados"
            : sync === "error"
              ? "Falha na sincronização"
              : "Salvando..."}
        </div>
        <footer>
          FC{" "}
          <span>
            Fábio Cruz<small>{session.user.email}</small>
          </span>
          <button title="Sair" onClick={() => supabase.auth.signOut()}>
            <LogOut />
          </button>
        </footer>
      </aside>
      <main>
        <header>
          <button
            type="button"
            className="mobileMenuButton"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Abrir menu"
            aria-expanded={mobileNavOpen}
          >
            <Menu />
          </button>
          <div className="mainHeaderTitle">
            <small>{localUi.panelLabel}</small>
            <h1>{pageTitle}</h1>
          </div>
          <div className="headerActions">
            {page === "crm-orders" ? (
              <button className="secondary crmBackToSales" onClick={() => setPage("sales")}>
                <ChevronLeft /> Voltar
              </button>
            ) : null}
            {page === "clients" ? (
              <button className="secondary clientInsightsButton" onClick={() => setClientInsightsOpen(true)}>
                <Star /> VIP e sumidos
              </button>
            ) : null}
            {page === "sales" ? (
              <button
                className={"secondary crmOrdersSalesButton" + (crmPendingCount ? " hasPending" : "")}
                onClick={() => setPage("crm-orders")}
              >
                <Inbox /> Pedidos para aprovar
                {crmPendingCount ? <span className="crmOrdersBadge">{crmPendingCount}</span> : null}
              </button>
            ) : null}
            {crmPendingCount > 0 && page !== "crm-orders" && page !== "sales" ? (
              <button
                className="secondary crmOrdersHeaderAlert"
                onClick={() => setPage("crm-orders")}
              >
                <Inbox />
                {crmPendingCount === 1
                  ? "1 pedido do CRM para aprovar"
                  : `${crmPendingCount} pedidos do CRM para aprovar`}
              </button>
            ) : null}
            {page === "finance" ? (
              <button
                className="secondary revenueHistoryButton"
                onClick={() => setModal({ type: "revenueHistory" })}
              >
                <BarChart3 /> Histórico de faturamento
              </button>
            ) : null}
                        {page === "dashboard" || page === "finance" ? (
              <button
                className="secondary reportButton"
                onClick={() =>
                  captureReport().catch(() =>
                    notify(
                      "Não foi possível capturar o painel. Tente novamente.",
                    ),
                  )
                }
              >
                <Printer /> Capturar relatório (PNG)
              </button>
            ) : null}
            {page === "stock" ? (
              <button
                className="secondary stockReportHeaderButton"
                onClick={() => setModal({ type: "stockReport" })}
              >
                <ReceiptText /> Relatório
              </button>
            ) : null}
            {action ? (
              <button
                className="primary"
                disabled={editingBlocked}
                onClick={() =>
                  action[1] === "sale"
                    ? setSaleTypeChooserOpen(true)
                    : setModal({ type: action[1] })
                }
              >
                <Plus />
                {action[0]}
              </button>
            ) : null}
          </div>
        </header>
        {sealedResale ? (
          <SealedResaleDialog
            d={data}
            set={setData}
            saleId={sealedResale.id}
            close={() => setSealedResale(null)}
            notify={notify}
          />
        ) : null}
        {clientInsightsOpen ? (
          <ClientInsightsDialog d={data} close={() => setClientInsightsOpen(false)} />
        ) : null}
        {saleTypeChooserOpen ? (
          <div
            className="overlay saleTypeChooserOverlay"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setSaleTypeChooserOpen(false);
            }}
          >
            <div
              className="systemDialog saleTypeChooser"
              onKeyDown={(event) => {
                if (event.key === "Escape") setSaleTypeChooserOpen(false);
              }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="sale-type-chooser-title"
            >
              <header>
                <div>
                  <h2 id="sale-type-chooser-title">Novo lançamento</h2>
                  <p>Que tipo de venda você quer lançar?</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSaleTypeChooserOpen(false)}
                  aria-label="Fechar"
                >
                  <X />
                </button>
              </header>
              <div className="saleTypeOptions">
                <button
                  type="button"
                  autoFocus
                  onClick={() => {
                    setSaleTypeChooserOpen(false);
                    setModal({ type: "sale" });
                  }}
                >
                  <UserRound />
                  <b>Venda direta</b>
                  <small>Cliente da DAF, com pagamento e entrega combinados por vocês.</small>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSaleTypeChooserOpen(false);
                    setModal({ type: "marketplace" });
                  }}
                >
                  <ShoppingBag />
                  <b>Venda de marketplace</b>
                  <small>Pedido do TikTok Shop ou da Shopee, com taxa e repasse da plataforma.</small>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSaleTypeChooserOpen(false);
                    setSealedResale({});
                  }}
                >
                  <PackageOpen />
                  <b>Perfume lacrado</b>
                  <small>Revenda de perfume do fornecedor parceiro. Lança só o lucro da operação.</small>
                </button>
              </div>
            </div>
          </div>
        ) : null}
        <section className={"content contentPage-" + page}>
          {saveNotice && <div className="card" role="alert"><p>{saveNotice}</p><button onClick={exportDraft}>Exportar rascunho</button><button onClick={loadCurrent}>Carregar estado salvo</button></div>}
          <div inert={editingBlocked} style={{display:"contents"}}>
          {page === "crm-orders" ? (
            <CrmOrdersPage
              d={data}
              orders={crmOrders}
              refresh={refreshCrmOrders}
              approve={approveCrmOrder}
              reject={rejectCrmOrder}
              notify={notify}
            />
          ) : page === "crm" ? (
            <CRMFeedPanel userId={session.user.id} synced={ready && sync === "saved" && !blocked.current} />
          ) : page === "dashboard" ? (
            <Dash d={data} set={setData} />
          ) : page === "sales" ? (
            <Sales
              d={data}
              edit={editSale}
              set={setData}
              notify={notify}
            />
          ) : page === "prepare" ? (
            <Prepare d={data} set={setData} notify={notify} />
          ) : page === "shipping" ? (
            <Shipping d={data} set={setData} notify={notify} />
          ) : page === "shipping-mandabem" ? (
            <MandaBem d={data} set={setData} notify={notify} />
          ) : page === "receivables" ? (
            <Receivables
              d={data}
              set={setData}
              edit={editSale}
              notify={notify}
            />
          ) : page === "payables" ? (
            <Payables
              d={data}
              set={setData}
              edit={(id) => setModal({ type: "purchaseEdit", id })}
              notify={notify}
            />
          ) : page === "stock" || page === "stock-supplies" ? (
            <Stock
              d={data}
              mode={page === "stock-supplies" ? "supplies" : "perfumes"}
              set={setData}
              add={() => setModal({ type: "supply" })}
              addProduct={() => setModal({ type: "product" })}
              editSupply={(id) => setModal({ type: "supplyEdit", id })}
              edit={(id) => setModal({ type: "product", id })}
              notify={notify}
              pendingPerfumeCount={pendingPerfumeCount}
              openPendingPerfumes={() => setModal({ type: "pendingPerfumes" })}
            />
          ) : page === "stock-catalog" ? (
            <CatalogMirrorPanel d={data} set={setData} />
          ) : page === "purchases" ? (
            <Purchases
              d={data}
              set={setData}
              notify={notify}
              edit={(id) => setModal({ type: "purchaseEdit", id })}
            />
          ) : page === "clients" ? (
            <Clients
              d={data}
              set={setData}
              history={setHistory}
              edit={(id) => setModal({ type: "client", id })}
              notify={notify}
            />
          ) : page === "suppliers" ? (
            <Suppliers
              d={data}
              set={setData}
              history={setSupplierHistory}
              edit={(id) => setModal({ type: "supplier", id })}
              notify={notify}
            />
          ) : page === "team" ? (
            <TeamMembers d={data} set={setData} notify={notify} />
          ) : page === "brands" ? (
            <BrandManager
              d={data}
              set={setData}
              notify={notify}
              embedded
            />
          ) : page === "finance-pricing" ? (
            <PricingCalculator d={data} set={setData} notify={notify} />
          ) : page === "achievements" ? (
            <Achievements d={data} />
          ) : page === "settings" ? (
            <SettingsPage
              theme={theme}
              setTheme={setTheme}
              settings={localUi}
              setSettings={setLocalUi}
              notify={notify}
            />
          ) : (
            <Finance d={data} totals={totals} set={setData} notify={notify} />
          )}
          </div>
        </section>
      </main>
      <div inert={editingBlocked} style={{display:"contents"}}>
      {modal?.type === "revenueHistory" ? (
        <RevenueHistoryModal d={data} close={() => setModal(null)} />
      ) : modal?.type === "pendingPerfumes" ? (
        <PendingPerfumes
          d={data}
          set={setData}
          close={() => setModal(null)}
          notify={notify}
        />
      ) : modal?.type === "supplyEdit" || modal?.type === "purchaseEdit" ? (
        <InventoryEdit
          modal={modal}
          d={data}
          set={setData}
          close={() => setModal(null)}
        />
      ) : modal?.type === "stockReport" ? (
        <StockReport
          d={data}
          close={() => setModal(null)}
        />
      ) : modal ? (
        <Form
          modal={modal}
          d={data}
          set={setData}
          close={() => setModal(null)}
        />
      ) : null}
      </div>
      {history ? (
        <History id={history} d={data} close={() => setHistory(0)} />
      ) : null}
      {supplierHistory ? (
        <SupplierHistory
          name={supplierHistory}
          d={data}
          close={() => setSupplierHistory("")}
        />
      ) : null}
      {toast ? (
        <div className="toast">
          <Check />
          {toast}
        </div>
      ) : null}
    </div>
    </CrmReservedContext.Provider>
  );
}

function normalizeData(stored: any): D {
  const merged = { ...blank, ...stored };
  const bottleNumberRemaps = new Map<number, Map<number, number>>();
  const normalizedProducts = (merged.products || []).map((p: P) => {
    const parsed = parseBottleMarker(p.name);
    const storedCurrent = Math.max(0, Number(p.bottleNumber) || 0);
    const rawHistory = Array.isArray(p.bottleHistory)
      ? p.bottleHistory.map((entry) => ({
          ...entry,
          number: Math.max(1, Number(entry.number) || 1),
        }))
      : [];
    const historyCurrent = rawHistory.length
      ? Math.max(0, ...rawHistory.map((entry) => entry.number))
      : 0;
    // Se o usuário corrigiu manualmente o frasco atual para um número menor,
    // essa informação é soberana. O histórico acima desse número era uma
    // numeração incorreta e deve acompanhar o frasco corrigido.
    const inferredNumber = Math.max(
      1,
      storedCurrent || parsed.number || historyCurrent || 1,
    );
    let historyForCurrent = rawHistory;
    if (historyCurrent > inferredNumber) {
      const staleEntries = rawHistory
        .filter((entry) => entry.number > inferredNumber)
        .sort((a, b) => b.number - a.number);
      const staleCurrent = staleEntries[0];
      const remap = new Map<number, number>();
      staleEntries.forEach((entry) => remap.set(entry.number, inferredNumber));
      bottleNumberRemaps.set(p.id, remap);
      historyForCurrent = [
        ...rawHistory.filter((entry) => entry.number < inferredNumber),
        {
          ...(staleCurrent || {}),
          number: inferredNumber,
          assumedSold: false,
        },
      ];
    }
    return {
      ...p,
      name: parsed.name,
      category: p.category === "Importado" ? "Designer" : p.category,
      gender: p.gender || "Unissex",
      apc: p.apc ?? 1,
      bottleNumber: inferredNumber,
      bottleHistory:
        parsed.number && !rawHistory.length
          ? normalizeBottleHistory(
              { ...p, bottleHistory: [{ number: parsed.number }] },
              inferredNumber,
            )
          : normalizeBottleHistory(
              { ...p, bottleHistory: historyForCurrent },
              inferredNumber,
            ),
    };
  });

  type ProductAlias = {
    productId: number;
    bottleByOldNumber: Map<number, number>;
    fallbackBottle: number;
  };
  const productAliases = new Map<number, ProductAlias>();
  const productGroups = new Map<string, P[]>();
  normalizedProducts.forEach((product: P) => {
    // Adopted UUIDs are separate entities even when their display names match.
    const key = product.externalId ? "uuid:" + product.externalId : perfumeIdentity(product.brand, product.name);
    const current = productGroups.get(key) || [];
    current.push(product);
    productGroups.set(key, current);
  });

  const products: P[] = [];
  productGroups.forEach((group) => {
    if (group.length === 1) {
      const product = group[0];
      const bottleByOldNumber = new Map<number, number>();
      (product.bottleHistory || []).forEach((entry) =>
        bottleByOldNumber.set(entry.number, entry.number),
      );
      const currentBottle = Math.max(1, Number(product.bottleNumber) || 1);
      const detectedRemap = bottleNumberRemaps.get(product.id);
      detectedRemap?.forEach((newNumber, oldNumber) =>
        bottleByOldNumber.set(oldNumber, newNumber),
      );

      const isVibrato =
        perfumeIdentity(product.brand, product.name) === "sospiro vibrato";
      if (isVibrato && currentBottle >= 4) {
        // Estes pedidos foram registrados antes do controle correto de frascos
        // e pertencem ao frasco imediatamente anterior ao atual (frasco 3).
        bottleByOldNumber.set(1, currentBottle - 1);
      }

      productAliases.set(product.id, {
        productId: product.id,
        bottleByOldNumber,
        // Registros sem numeração pertencem ao último frasco encerrado.
        fallbackBottle:
          (product.bottleHistory?.length || 0) > 1
            ? Math.max(1, currentBottle - 1)
            : currentBottle,
      });

      const normalizedHistory = normalizeBottleHistory(product, currentBottle);
      products.push({
        ...product,
        bottleHistory: isVibrato && currentBottle >= 4
          ? normalizedHistory.map((entry) => ({
              ...entry,
              assumedSold:
                entry.number < currentBottle - 1
                  ? true
                  : entry.number === currentBottle - 1
                    ? false
                    : entry.assumedSold,
            }))
          : normalizedHistory,
      });
      return;
    }

    const tokens = group.flatMap((product) => {
      const history = product.bottleHistory?.length
        ? product.bottleHistory
        : [{ number: Math.max(1, Number(product.bottleNumber) || 1) }];
      return history.map((entry, historyIndex) => ({
        sourceId: product.id,
        oldNumber: Math.max(1, Number(entry.number) || 1),
        sourceCurrent: Math.max(1, Number(product.bottleNumber) || 1),
        sourceIndex: historyIndex,
        entry,
      }));
    });

    tokens.sort((a, b) => {
      const aDate = String(a.entry.date || "");
      const bDate = String(b.entry.date || "");
      if (aDate && bDate && aDate !== bDate) return aDate.localeCompare(bDate);
      if (aDate && !bDate) return 1;
      if (!aDate && bDate) return -1;
      return a.sourceId - b.sourceId || a.sourceIndex - b.sourceIndex;
    });

    const purchaseBottleNumbers = new Map<number, number>();
    const sourceBottleMaps = new Map<number, Map<number, number>>();
    const mergedHistory: BottleHistoryEntry[] = [];
    let nextBottleNumber = 1;

    tokens.forEach((token) => {
      const purchaseId = token.entry.purchaseId
        ? Number(token.entry.purchaseId)
        : undefined;
      let newNumber =
        purchaseId && purchaseBottleNumbers.has(purchaseId)
          ? purchaseBottleNumbers.get(purchaseId)!
          : nextBottleNumber++;

      if (purchaseId && !purchaseBottleNumbers.has(purchaseId)) {
        purchaseBottleNumbers.set(purchaseId, newNumber);
      }
      if (!sourceBottleMaps.has(token.sourceId)) {
        sourceBottleMaps.set(token.sourceId, new Map<number, number>());
      }
      sourceBottleMaps.get(token.sourceId)!.set(token.oldNumber, newNumber);

      if (!mergedHistory.some((entry) => entry.number === newNumber)) {
        mergedHistory.push({
          number: newNumber,
          date: token.entry.date,
          purchaseId,
          ml: token.entry.ml ? Number(token.entry.ml) : undefined,
          assumedSold: Boolean(token.entry.assumedSold),
        });
      }
    });

    const sourceCurrentBottle = (product: P) => {
      const map = sourceBottleMaps.get(product.id) || new Map<number, number>();
      return (
        map.get(Math.max(1, Number(product.bottleNumber) || 1)) ||
        Math.max(1, ...Array.from(map.values()))
      );
    };

    const canonical = [...group].sort((a, b) => {
      const bottleDelta = sourceCurrentBottle(b) - sourceCurrentBottle(a);
      if (bottleDelta) return bottleDelta;
      const activeDelta = Number(b.stock > 0) - Number(a.stock > 0);
      if (activeDelta) return activeDelta;
      return b.id - a.id;
    })[0];

    group.forEach((product) => {
      productAliases.set(product.id, {
        productId: canonical.id,
        bottleByOldNumber:
          sourceBottleMaps.get(product.id) || new Map<number, number>(),
        fallbackBottle: sourceCurrentBottle(product),
      });
    });

    const positiveVolume = group.reduce(
      (sum, product) => sum + Math.max(0, Number(product.stock) || 0),
      0,
    );
    const weightedCost =
      positiveVolume > 0
        ? group.reduce(
            (sum, product) =>
              sum +
              Math.max(0, Number(product.stock) || 0) *
                Math.max(0, Number(product.cost) || 0),
            0,
          ) / positiveVolume
        : Math.max(0, Number(canonical.cost) || 0);

    const mergedBottleNumber = Math.max(
      1,
      ...mergedHistory.map((entry) => entry.number),
    );
    const mergedProduct: P = {
      ...canonical,
      name: parseBottleMarker(canonical.name).name,
      stock: positiveVolume,
      cost: weightedCost,
      apc: group.some((product) => Number(product.apc) > 0) ? 1 : 0,
      bottleNumber: mergedBottleNumber,
      bottleHistory: mergedHistory.sort((a, b) => a.number - b.number),
    };
    products.push({
      ...mergedProduct,
      bottleHistory: normalizeBottleHistory(
        mergedProduct,
        mergedBottleNumber,
      ),
    });
  });

  const brands = Array.from(
    new Set([
      ...(merged.brands || []),
      ...products.map((p: P) => p.brand).filter(Boolean),
    ]),
  ) as string[];
  const cleanSupplierName = (value: unknown) =>
    String(value || "")
      .trim()
      .replace(/\s+/g, " ");
  const supplierKey = (value: unknown) =>
    cleanSupplierName(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const supplierByKey = new Map<string, string>();
  [
    ...(merged.suppliers || []),
    ...(merged.purchases || []).map((purchase: B) => purchase.supplier),
  ]
    .map(cleanSupplierName)
    .filter(Boolean)
    .forEach((name) => {
      const key = supplierKey(name);
      if (!supplierByKey.has(key)) supplierByKey.set(key, name);
    });
  const suppliers = [...supplierByKey.values()];
  const storedSupplierTypes = merged.supplierTypes || {};
  const storedSupplierDates = merged.supplierDates || {};
  const storedSupplierTypeByKey = new Map<string, SupplierType>(
    Object.entries(storedSupplierTypes).map(
      ([name, type]) =>
        [
          supplierKey(name),
          SUPPLIER_TYPES.includes(type as SupplierType)
            ? (type as SupplierType)
            : "Outros",
        ] as [string, SupplierType],
    ),
  );
  const storedSupplierDateByKey = new Map<string, string>(
    Object.entries(storedSupplierDates).map(
      ([name, date]) => [supplierKey(name), String(date || "")] as [string, string],
    ),
  );
  const supplierTypes = Object.fromEntries(
    suppliers.map((name) => {
      const key = supplierKey(name);
      const forcedType: SupplierType | undefined =
        key === supplierKey("The King of Parfums") ||
        key === supplierKey("TW Perfumes")
          ? "Fornecedor de perfumes"
          : key === supplierKey("Mercado Livre")
            ? "Fornecedor geral"
            : undefined;
      return [
        name,
        forcedType || storedSupplierTypeByKey.get(key) || "Outros",
      ];
    }),
  ) as Record<string, SupplierType>;
  const supplierDates = Object.fromEntries(
    suppliers.map((name) => {
      const key = supplierKey(name);
      const purchaseDates = (merged.purchases || [])
        .filter((purchase: B) => supplierKey(purchase.supplier) === key)
        .map((purchase: B) => purchase.date)
        .filter(Boolean)
        .sort();
      return [
        name,
        storedSupplierDateByKey.get(key) || purchaseDates[0] || today(),
      ];
    }),
  ) as Record<string, string>;
  const purchases = (merged.purchases || []).map((purchase: B) => {
    const cleaned = cleanSupplierName(purchase.supplier);
    const cleanedDescription =
      purchase.type === "Perfume"
        ? String(purchase.description || "")
            .replace(/\s*\(\s*frasco\s*\d+\s*\)\s*$/i, "")
            .trim()
        : purchase.description;
    const payment = purchase.payment === "À prazo" ? "À prazo" : "À vista";
    const paid =
      payment === "À prazo"
        ? Math.max(0, Math.min(Number(purchase.total) || 0, Number(purchase.paid) || 0))
        : Math.max(0, Number(purchase.total) || 0);
    const installments = purchase.installments?.length
      ? purchase.installments.map((installment) => ({
          date: String(installment.date || ""),
          amount: Math.max(0, Number(installment.amount) || 0),
          paid: Boolean(installment.paid),
        }))
      : payment === "À prazo" && purchase.dueDate
        ? [{
            date: String(purchase.dueDate),
            amount:
              Number(purchase.installment) ||
              Math.max(0, Number(purchase.total) - paid),
            paid: false,
          }]
        : [];
    return {
      ...purchase,
      description: cleanedDescription,
      supplier: supplierByKey.get(supplierKey(cleaned)) || cleaned,
      payment,
      paid,
      dueDate: installments[0]?.date,
      installment: installments[0]?.amount,
      installments,
      arrivalStatus:
        purchase.type === "Perfume"
          ? purchase.arrivalStatus === "pending"
            ? "pending"
            : "received"
          : undefined,
      perfumeApc:
        purchase.type === "Perfume"
          ? Boolean(purchase.perfumeApc)
          : undefined,
    };
  });
  const normalizedClients = (merged.clients || []).map((client: C) => ({
    ...client,
    phone: formatClientPhone(client.phone),
    cpf: formatCpf(client.cpf),
    leadSource: LEAD_SOURCES.includes(client.leadSource as LeadSource)
      ? client.leadSource
      : undefined,
  }));
  const rawSales = (merged.sales || []) as V[];
  const ids = rawSales.map((sale) => sale.id).sort((a, b) => a - b);
  const needsSequentialIds =
    !merged.orderSequenceVersion && ids.some((id, index) => id !== index + 1);
  const sequentialIds = new Map<number, number>();
  if (needsSequentialIds) {
    [...rawSales]
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
      .forEach((sale, index) => sequentialIds.set(sale.id, index + 1));
  }
  let normalizedSales = rawSales.map((s: V) => {
    const marketplaceSale = isMarketplaceSale(s);
    const linkedCustomer = normalizedClients.find(
      (client: C) => client.id === s.clientId,
    );
    return {
      ...s,
      id: needsSequentialIds ? sequentialIds.get(s.id) || s.id : s.id,
      clientId:
        s.clientId ||
        (marketplaceSale
          ? normalizedClients.find(
              (client: C) =>
                client.name.trim().toLowerCase() ===
                String(s.customerName || "").trim().toLowerCase(),
            )?.id || 0
          : 0),
      customerName:
        s.customerName || (marketplaceSale ? linkedCustomer?.name : undefined),
      payment: marketplaceSale ? "À prazo" : s.payment,
      sent: Boolean(s.sent),
      status: s.status || "active",
      // Vendas de marketplace (TikTok Shop, Shopee) não são atribuídas a sócio.
      sellerId: marketplaceSale ? undefined : Number(s.sellerId) || undefined,
      expenses: Number(s.expenses || 0),
      supplyOverrides: Object.fromEntries(
        Object.entries(s.supplyOverrides || {}).map(([name, qty]) => [
          name,
          Math.max(0, Number(qty) || 0),
        ]),
      ),
      channel: s.channel || "direct",
      marketplaceFee: Number(s.marketplaceFee || 0),
      marketplacePayoutReceived: Boolean(s.marketplacePayoutReceived),
      shippingCost: Number(s.shippingCost || 0),
      shippingPaidBy:
        Number(s.shippingCost || 0) > 0 ? "daf" : s.shippingPaidBy || "client",
      accumulatingDecants: Boolean(s.accumulatingDecants),
      historical:
        !s.sealedResale &&
        (Boolean(s.historical) || (!marketplaceSale && (s.items || []).length === 0)),
      items: (s.items || []).map((item: L) => {
        const alias = productAliases.get(item.productId);
        const oldBottleNumber = item.bottleNumber
          ? Math.max(1, Number(item.bottleNumber))
          : undefined;
        const bottleNumber = alias
          ? oldBottleNumber
            ? alias.bottleByOldNumber.get(oldBottleNumber) ||
              alias.fallbackBottle
            : alias.fallbackBottle
          : oldBottleNumber;
        return {
          ...item,
          productId: alias?.productId || item.productId,
          isApc: Boolean(item.isApc),
          bottleNumber,
          unitCost:
            item.unitCost ??
            normalizedProducts.find((p: P) => p.id === item.productId)?.cost ??
            products.find((p: P) => p.id === (alias?.productId || item.productId))
              ?.cost ??
            0,
        };
      }),
      installments: s.installments?.length
        ? s.installments
        : s.dueDate
          ? [
              {
                date: s.dueDate,
                amount: s.installment || Math.max(0, s.total - s.paid),
              },
            ]
          : [],
    } as V;
  });

  const needsHacivatBottleCorrection =
    Math.max(0, Number(merged.hacivatBottleCorrectionVersion) || 0) < 1;
  if (needsHacivatBottleCorrection) {
    const hacivatIndex = products.findIndex((product) =>
      perfumeIdentity(product.brand, product.name).endsWith(" hacivat"),
    );
    if (hacivatIndex >= 0) {
      const hacivat = products[hacivatIndex];
      const hacivatId = hacivat.id;
      normalizedSales = normalizedSales.map((sale) => ({
        ...sale,
        items: sale.items.map((item) =>
          item.productId === hacivatId && Number(item.bottleNumber) === 4
            ? { ...item, bottleNumber: 3 }
            : item,
        ),
      }));

      const correctedBottleNumber = 4;
      const correctedHistory = normalizeBottleHistory(
        {
          ...hacivat,
          bottleNumber: correctedBottleNumber,
        },
        correctedBottleNumber,
      ).map((entry) =>
        entry.number === 3 || entry.number === 4
          ? { ...entry, assumedSold: false }
          : entry,
      );

      products[hacivatIndex] = {
        ...hacivat,
        bottleNumber: correctedBottleNumber,
        bottleHistory: correctedHistory,
      };
    }
  }

  let normalizedSupplies = (merged.supplies || []).map((s: S) => {
    const pendingLots = (s.pendingLots || []).map((lot) => ({
      ...lot,
      qty: Math.max(0, Number(lot.qty) || 0),
      cost: Math.max(0, Number(lot.cost) || 0),
    }));
    const pendingPurchaseIds = new Set(
      pendingLots.map((lot) => Number(lot.purchaseId)),
    );
    const matchingActivePurchase = [...purchases]
      .filter(
        (purchase) =>
          purchase.type === "Suprimento / insumo" &&
          supplyStockKey(purchase.description) === supplyStockKey(s.name) &&
          !pendingPurchaseIds.has(Number(purchase.id)),
      )
      .sort(
        (a, b) =>
          String(b.date || "").localeCompare(String(a.date || "")) ||
          Number(b.id) - Number(a.id),
      )[0];
    const stock = Math.max(0, Number(s.stock) || 0);
    const inferredLotQty = Math.max(
      stock,
      Math.max(0, Number(s.activeLotQty) || 0),
      Math.max(0, Number(matchingActivePurchase?.qty) || 0),
    );
    return {
      ...s,
      stock,
      attachCost: Boolean(s.attachCost),
      activeLotQty: inferredLotQty,
      activeLotPurchaseId:
        Number(s.activeLotPurchaseId) ||
        (matchingActivePurchase ? Number(matchingActivePurchase.id) : undefined),
      pendingLots,
    };
  });
  if (!merged.supplyInventoryVersion) {
    normalizedSales.forEach((sale) => {
      normalizedSupplies = moveSupplyStock(normalizedSupplies, sale, -1);
    });
  }
  normalizedSupplies = normalizedSupplies.map(activateNextSupplyLot);
  const normalizedTeamMembers: TeamMember[] =
    Array.isArray(merged.teamMembers) && merged.teamMembers.length
      ? merged.teamMembers.map((member: TeamMember) => ({
          id: Number(member.id) || Date.now(),
          name: String(member.name || "").trim(),
          role: member.role === "employee" ? "employee" : "partner",
          equityPercent:
            member.role === "employee"
              ? undefined
              : Math.max(0, Number(member.equityPercent) || 0),
          salary:
            member.role === "employee"
              ? Math.max(0, Number(member.salary) || 0)
              : undefined,
          commissionPercent:
            member.role === "employee"
              ? Math.max(0, Number(member.commissionPercent) || 0)
              : undefined,
          position:
            member.role === "employee" ? String(member.position || "") : undefined,
          active: member.active !== false,
        }))
      : DEFAULT_TEAM_MEMBERS.map((member) => ({ ...member }));

  // O catálogo usa o tamanho cadastrado do frasco atual (e não 100 ml para todos).
  return withRegisteredBottleSizes({
    ...merged,
    products: merged.restockPrioritySeed ? products : seedRestockPriorities(products),
    restockPrioritySeed: 1,
    orderSequenceVersion: 1,
    supplyInventoryVersion: 1,
    hacivatBottleCorrectionVersion: 1,
    marketplacePayoutDays: {
      "TikTok Shop": Number(merged.marketplacePayoutDays?.["TikTok Shop"] || 9),
      Shopee: Number(merged.marketplacePayoutDays?.Shopee || 7),
    },
    catalogSettings: catalogSettingsForPersistence(merged.catalogSettings),
    dashboardSupplyReportIds: Array.isArray(stored?.dashboardSupplyReportIds)
      ? stored.dashboardSupplyReportIds
          .map((id: unknown) => Number(id))
          .filter((id: number) => normalizedSupplies.some((s: S) => s.id === id))
      : normalizedSupplies.map((s: S) => s.id),
    purchases,
    supplies: normalizedSupplies,
    clients: normalizedClients,
    suppliers,
    supplierTypes,
    supplierDates,
    brands,
    sales: normalizedSales,
    teamMembers: normalizedTeamMembers,
  });
}
function readLocal(): D {
  try {
    const stored = JSON.parse(localStorage.getItem("daf-v4") || "null");
    return stored ? normalizeData(stored) : blank;
  } catch {
    return blank;
  }
}
function SetupRequired() {
  return (
    <div className="authPage">
      <div className="authCard">
        <CloudOff />
        <h1>Supabase não configurado</h1>
        <p>
          Adicione as variáveis VITE_SUPABASE_URL e
          VITE_SUPABASE_PUBLISHABLE_KEY na Vercel.
        </p>
      </div>
    </div>
  );
}
function Auth() {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: any) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    const f = Object.fromEntries(new FormData(e.currentTarget)),
      email = String(f.email),
      password = String(f.password);
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    setBusy(false);
    setMessage(error ? "E-mail ou senha incorretos." : "");
  }
  return (
    <div className="authPage">
      <form className="authCard" onSubmit={submit}>
        <img className="authLogo" src={SIDEBAR_LOGO} alt="DAF Splits" />
        <small>SISTEMA DE GESTÃO</small>
        <h1>Entrar no sistema</h1>
        <label>
          <span>E-mail</span>
          <input name="email" type="email" required />
        </label>
        <label>
          <span>Senha</span>
          <input name="password" type="password" minLength={6} required />
        </label>
        {message ? <p className="authMessage">{message}</p> : null}
        <button className="primary" disabled={busy}>
          {busy ? "Aguarde..." : "Entrar"}
        </button>
      </form>
    </div>
  );
}

function SettingsPage({
  theme,
  setTheme,
  settings,
  setSettings,
  notify,
}: {
  theme: "dark" | "light";
  setTheme: (value: "dark" | "light") => void;
  settings: LocalUiSettings;
  setSettings: (value: LocalUiSettings) => void;
  notify: (message: string) => void;
}) {
  function update<K extends keyof LocalUiSettings>(
    key: K,
    value: LocalUiSettings[K],
  ) {
    setSettings({ ...settings, [key]: value });
  }

  const paletteKey = theme === "dark" ? "darkPalette" : "lightPalette";
  const activePalette = settings[paletteKey];
  const paletteFields: Array<[keyof SystemPalette, string]> = [
    ["background", "Fundo geral"],
    ["panel", "Painéis principais"],
    ["panel2", "Painéis secundários"],
    ["panel3", "Painéis terciários"],
    ["sidebar", "Menu lateral"],
    ["input", "Campos de formulário"],
    ["hover", "Hover e seleção"],
    ["line", "Bordas"],
    ["lineStrong", "Bordas fortes"],
    ["text", "Texto principal"],
    ["muted", "Texto secundário"],
    ["accent", "Cor de destaque"],
    ["accentStrong", "Destaque forte"],
    ["gold", "Cor secundária"],
    ["success", "Sucesso / positivo"],
    ["warning", "Avisos"],
    ["danger", "Erro / crítico"],
    ["cyan", "Ciano / informativos"],
    ["healthCritical", "Saúde — crítico"],
    ["healthModerate", "Saúde — moderado"],
    ["healthHealthy", "Saúde — saudável"],
    ["paymentPix", "Gráfico — Pix"],
    ["paymentCard", "Gráfico — cartão"],
    ["paymentInstallment", "Gráfico — à prazo"],
    ["paymentMarketplace", "Gráfico — marketplace"],
    ["orderDirect", "Pedidos — venda direta"],
    ["orderTiktok", "Pedidos — TikTok"],
    ["orderShopee", "Pedidos — Shopee"],
    ["orderCancelled", "Pedidos — cancelados"],
    ["categoryNiche", "Categoria — nicho"],
    ["categoryArabic", "Categoria — árabe"],
    ["categoryDesigner", "Categoria — designer"],
  ];

  function updatePalette(key: keyof SystemPalette, value: string) {
    setSettings({
      ...settings,
      [paletteKey]: {
        ...activePalette,
        [key]: value,
      },
    });
  }

  function moveMenu(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= settings.menuOrder.length) return;
    const next = [...settings.menuOrder];
    [next[index], next[target]] = [next[target], next[index]];
    update("menuOrder", next);
  }

  function resetLocalSettings() {
    optionalLocalRemove("daf-ui-settings");
    optionalLocalRemove("daf-theme");
    setSettings({
      ...DEFAULT_LOCAL_UI_SETTINGS,
      menuOrder: [...DEFAULT_MENU_ORDER],
      darkPalette: { ...DARK_SYSTEM_PALETTE },
      lightPalette: { ...LIGHT_SYSTEM_PALETTE },
    });
    setTheme("dark");
    notify("Configurações locais restauradas para o padrão.");
  }

  return (
    <div className="settingsWorkspace">
      <div className="panel settingsIntro">
        <div>
          <span className="eyebrow">Personalização local</span>
          <h2>Configurações do sistema</h2>
          <p>
            Estas preferências ficam salvas somente neste navegador e não
            alteram a interface dos outros usuários.
          </p>
        </div>
        <Settings />
      </div>

      <div className="settingsGrid">
        <div className="panel settingsSection">
          <div className="panelHeading">
            <div>
              <span className="eyebrow">Aparência</span>
              <h2>Tema e cores</h2>
            </div>
            <Palette />
          </div>

          <div className="themeSettingRow">
            <div>
              <b>Modo da interface</b>
              <small>Alterna apenas neste navegador.</small>
            </div>
            <button
              type="button"
              className="themeToggle settingsThemeToggle"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? <Sun /> : <Moon />}
              {theme === "dark" ? "Ativar modo claro" : "Ativar modo escuro"}
            </button>
          </div>

          <div className="menuZoomSetting">
            <div>
              <b>Zoom do menu</b>
              <small>
                Ajusta o tamanho do menu lateral apenas neste navegador.
              </small>
            </div>
            <div className="menuZoomControl">
              <input
                type="range"
                min="80"
                max="130"
                step="5"
                value={settings.menuZoom}
                onChange={(event) =>
                  update("menuZoom", Number(event.target.value))
                }
              />
              <b>{settings.menuZoom}%</b>
            </div>
          </div>

          <div className="settingsPaletteHead">
            <div>
              <b>Paleta do modo {theme === "dark" ? "escuro" : "claro"}</b>
              <small>
                Todas as cores abaixo são independentes por modo de interface.
              </small>
            </div>
            <span>{paletteFields.length} cores editáveis</span>
          </div>

          <div className="settingsColorGrid settingsColorGridFull">
            {paletteFields.map(([key, label]) => (
              <label key={key}>
                <span>{label}</span>
                <div className="colorSetting">
                  <ColorInput
                    aria-label={`Cor de ${label}`}
                    value={activePalette[key]}
                    onChange={(event) =>
                      updatePalette(key, event.target.value)
                    }
                  />
                  <input
                    value={activePalette[key]}
                    onChange={(event) =>
                      updatePalette(key, event.target.value)
                    }
                    maxLength={7}
                  />
                </div>
              </label>
            ))}
          </div>
        </div>

        <div className="panel settingsSection">
          <div className="panelHeading">
            <div>
              <span className="eyebrow">Identificação</span>
              <h2>Informações da interface</h2>
            </div>
            <Pencil />
          </div>

          <label>
            <span>Nome do sistema</span>
            <input
              value={settings.appName}
              onChange={(event) => update("appName", event.target.value)}
              placeholder="DAF Splits"
            />
          </label>
          <label>
            <span>Texto superior do painel</span>
            <input
              value={settings.panelLabel}
              onChange={(event) => update("panelLabel", event.target.value)}
              placeholder="PAINEL ADMINISTRATIVO"
            />
          </label>
        </div>
      </div>

      <div className="panel settingsMenuOrder">
        <div className="panelHeading">
          <div>
            <span className="eyebrow">Navegação</span>
            <h2>Ordem dos menus</h2>
            <p>
              Organize os menus na ordem que preferir. Esta ordem vale somente
              neste navegador.
            </p>
          </div>
          <Menu />
        </div>
        <div className="settingsMenuOrderList">
          {settings.menuOrder.map((id, index) => {
            const item = nav.find(([menuId]) => menuId === id);
            if (!item) return null;
            const [, label, Icon] = item;
            return (
              <div key={id} className="settingsMenuOrderItem">
                <span className="settingsMenuOrderIndex">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <Icon />
                <b>{label}</b>
                <div>
                  <button
                    type="button"
                    onClick={() => moveMenu(index, -1)}
                    disabled={index === 0}
                    aria-label={`Mover ${label} para cima`}
                    title="Mover para cima"
                  >
                    <ArrowUp />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveMenu(index, 1)}
                    disabled={index === settings.menuOrder.length - 1}
                    aria-label={`Mover ${label} para baixo`}
                    title="Mover para baixo"
                  >
                    <ArrowDown />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="panel settingsReset">
        <div>
          <b>Restaurar configurações visuais</b>
          <small>
            Remove tema, cores e textos personalizados apenas deste navegador.
          </small>
        </div>
        <button type="button" onClick={resetLocalSettings}>
          <RotateCcw />
          Resetar para o padrão
        </button>
      </div>
    </div>
  );
}

function Cards({ v }: { v: [string, string][] }) {
  return (
    <div className="cards">
      {v.map(([value, label]) => (
        <div key={label}>
          <span>{label}</span>
          <b>{value}</b>
        </div>
      ))}
    </div>
  );
}

type InteractiveDonutSegment = {
  label: string;
  value: number;
  color: string;
};

function donutPoint(radius: number, angle: number) {
  const radians = ((angle - 90) * Math.PI) / 180;
  return {
    x: 60 + radius * Math.cos(radians),
    y: 60 + radius * Math.sin(radians),
  };
}

function donutArcPath(startAngle: number, endAngle: number) {
  const outerRadius = 52;
  const innerRadius = 30;
  const safeEnd =
    endAngle - startAngle >= 359.999 ? startAngle + 359.999 : endAngle;
  const outerStart = donutPoint(outerRadius, startAngle);
  const outerEnd = donutPoint(outerRadius, safeEnd);
  const innerEnd = donutPoint(innerRadius, safeEnd);
  const innerStart = donutPoint(innerRadius, startAngle);
  const largeArc = safeEnd - startAngle > 180 ? 1 : 0;

  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${innerStart.x} ${innerStart.y}`,
    "Z",
  ].join(" ");
}

function InteractiveDonutChart({
  segments,
  centerTop,
  centerBottom,
  className = "",
  infoPrefix = "Selecionado",
}: {
  segments: InteractiveDonutSegment[];
  centerTop: string;
  centerBottom: string;
  className?: string;
  infoPrefix?: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const active = hovered ?? selected;
  const activeSegment = active === null ? null : segments[active] || null;
  const total = segments.reduce(
    (sum, segment) => sum + Math.max(0, segment.value),
    0,
  );

  let cursor = 0;
  const slices = segments.map((segment, index) => {
    const share = total ? Math.max(0, segment.value) / total : 0;
    const startAngle = cursor * 360;
    cursor += share;
    const endAngle = cursor * 360;
    const midAngle = startAngle + (endAngle - startAngle) / 2;
    const radians = ((midAngle - 90) * Math.PI) / 180;
    const explode = active === index ? 4 : 0;
    const labelPoint = donutPoint(41, midAngle);
    return {
      ...segment,
      index,
      share,
      startAngle,
      endAngle,
      dx: explode * Math.cos(radians),
      dy: explode * Math.sin(radians),
      labelPoint,
    };
  });

  return (
    <div className={`interactiveSvgDonut ${className}`}>
      <svg
        viewBox="0 0 120 120"
        role="img"
        aria-label="Gráfico interativo. Passe o mouse ou toque em uma cor para ver a porcentagem."
        onMouseLeave={() => setHovered(null)}
      >
        {total ? (
          slices.map((slice) =>
            slice.value > 0 ? (
              <g key={slice.label}>
                <path
                  d={donutArcPath(slice.startAngle, slice.endAngle)}
                  fill={slice.color}
                  className={
                    "interactiveDonutSlice" +
                    (active === slice.index ? " active" : "") +
                    (active !== null && active !== slice.index
                      ? " inactive"
                      : "")
                  }
                  transform={`translate(${slice.dx} ${slice.dy})`}
                  onMouseEnter={() => setHovered(slice.index)}
                  onClick={() =>
                    setSelected((current) =>
                      current === slice.index ? null : slice.index,
                    )
                  }
                />
                {active === slice.index ? (
                  <text
                    x={slice.labelPoint.x + slice.dx}
                    y={slice.labelPoint.y + slice.dy}
                    className="donutSlicePercentage"
                    textAnchor="middle"
                    dominantBaseline="middle"
                    pointerEvents="none"
                  >
                    {Math.round(slice.share * 100)}%
                  </text>
                ) : null}
              </g>
            ) : null,
          )
        ) : (
          <circle cx="60" cy="60" r="41" className="interactiveDonutEmpty" />
        )}
        <circle cx="60" cy="60" r="29" className="interactiveDonutHole" />
        <text
          x="60"
          y="56"
          textAnchor="middle"
          className="interactiveDonutCenterTop"
        >
          {centerTop}
        </text>
        <text
          x="60"
          y="69"
          textAnchor="middle"
          className="interactiveDonutCenterBottom"
        >
          {centerBottom}
        </text>
      </svg>
      {activeSegment ? (
        <div className="interactiveDonutInfo" role="status">
          <small>{infoPrefix}</small>
          <b>{activeSegment.label}</b>
        </div>
      ) : null}
    </div>
  );
}

type PeriodMetrics = {
  sales: V[];
  gross: number;
  paid: number;
  profit: number;
  margin: number;
  orders: number;
  ticket: number;
  bottles: number;
  apcs: number;
  ml: number;
  uniqueClients: number;
  perfumeCost: number;
  operatingExpenses: number;
  marketplaceGross: number;
};

function shiftMonthKey(monthKey: string, delta: number) {
  const date = new Date(monthKey + "-01T12:00:00");
  date.setMonth(date.getMonth() + delta);
  return (
    String(date.getFullYear()) +
    "-" +
    String(date.getMonth() + 1).padStart(2, "0")
  );
}
function monthDays(monthKey: string) {
  const parts = monthKey.split("-").map(Number);
  return new Date(parts[0], parts[1], 0).getDate();
}
// "novembro de 2026" -> "Novembro de 2026" (apenas a primeira letra maiúscula).
function formatMonthLabel(monthKey: string) {
  const label = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
  }).format(new Date(monthKey + "-01T12:00:00"));
  return label.charAt(0).toUpperCase() + label.slice(1);
}
function periodMonthLabel(monthKey: string) {
  return formatMonthLabel(monthKey);
}
function periodCutoffDay(monthKey: string) {
  const currentMonth = today().slice(0, 7);
  return monthKey === currentMonth
    ? Math.min(new Date().getDate(), monthDays(monthKey))
    : monthDays(monthKey);
}
function saleExpenseBreakdown(sale: V, d: D) {
  const supplies = packaging(sale, d.supplies).total;
  const freight =
    sale.shippingPaidBy === "daf" || Number(sale.shippingCost || 0) > 0
      ? Math.max(0, Number(sale.shippingCost || 0))
      : 0;
  const marketplace = Math.max(0, Number(sale.marketplaceFee || 0));
  const extra = Math.max(0, Number(sale.expenses || 0));
  const total = supplies + freight + marketplace + extra;
  return { supplies, freight, marketplace, extra, total };
}

function saleCostBreakdown(sale: V, d: D) {
  const perfumeCost = sale.items.reduce(
    (sum, item) =>
      sum +
      item.ml *
        (item.unitCost ??
          d.products.find((product) => product.id === item.productId)?.cost ??
          0),
    0,
  );
  const expenses = saleExpenseBreakdown(sale, d);
  return { perfumeCost, operatingExpenses: expenses.total };
}
function dateInRange(value: string, start: string, end: string) {
  return Boolean(value) && value >= start && value <= end;
}
function dateKey(date: Date) {
  const local = new Date(date);
  local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
  return local.toISOString().slice(0, 10);
}
function shiftDateKey(value: string, delta: number) {
  const date = new Date(value + "T12:00:00");
  date.setDate(date.getDate() + delta);
  return dateKey(date);
}
function previousEquivalentRange(start: string, end: string) {
  const startDate = new Date(start + "T12:00:00");
  const endDate = new Date(end + "T12:00:00");
  const span = Math.max(
    1,
    Math.round((endDate.getTime() - startDate.getTime()) / 86400000) + 1,
  );
  const previousEnd = shiftDateKey(start, -1);
  const previousStart = shiftDateKey(previousEnd, -(span - 1));
  return [previousStart, previousEnd] as const;
}
function dateKeysBetween(start: string, end: string) {
  const keys: string[] = [];
  let cursor = start;
  let guard = 0;
  while (cursor <= end && guard < 370) {
    keys.push(cursor);
    cursor = shiftDateKey(cursor, 1);
    guard += 1;
  }
  return keys;
}
function rangeLabel(start: string, end: string) {
  return start === end ? dateBR(start) : `${dateBR(start)} a ${dateBR(end)}`;
}
function rangeMetrics(d: D, start: string, end: string): PeriodMetrics {
  const sales = d.sales.filter((sale) => {
    if (
      sale.status === "cancelled" ||
      isNoCost(sale) ||
      isHistoricalSale(sale) ||
      !dateInRange(sale.date, start, end)
    )
      return false;
    return true;
  });
  let perfumeCost = 0;
  let operatingExpenses = 0;
  let profit = 0;
  sales.forEach((sale) => {
    const costs = saleCostBreakdown(sale, d);
    perfumeCost += costs.perfumeCost;
    operatingExpenses += costs.operatingExpenses;
    profit += sale.total - costs.perfumeCost - costs.operatingExpenses;
  });
  const gross = sales.reduce((sum, sale) => sum + Math.max(0, sale.total), 0);
  const paid = sales.reduce(
    (sum, sale) =>
      sum + Math.min(Math.max(0, sale.total), Math.max(0, sale.paid)),
    0,
  );
  const bottles = sales.reduce(
    (sum, sale) => sum + sale.items.filter((item) => !item.isApc).length,
    0,
  );
  const apcs = sales.reduce(
    (sum, sale) => sum + sale.items.filter((item) => Boolean(item.isApc)).length,
    0,
  );
  const ml = sales.reduce(
    (sum, sale) =>
      sum + sale.items.reduce((itemSum, item) => itemSum + Math.max(0, item.ml), 0),
    0,
  );
  const customers = new Set(
    sales.map((sale) =>
      sale.clientId
        ? "client:" + sale.clientId
        : "name:" + String(sale.customerName || "").trim().toLowerCase(),
    ),
  );
  const marketplaceGross = sales
    .filter(isMarketplaceSale)
    .reduce((sum, sale) => sum + Math.max(0, sale.total), 0);
  return {
    sales,
    gross,
    paid,
    profit,
    margin: gross ? (profit / gross) * 100 : 0,
    orders: sales.length,
    ticket: gross / (sales.length || 1),
    bottles,
    apcs,
    ml,
    uniqueClients: customers.size,
    perfumeCost,
    operatingExpenses,
    marketplaceGross,
  };
}
function periodMetrics(
  d: D,
  monthKey: string,
  cutoffDay = periodCutoffDay(monthKey),
): PeriodMetrics {
  return rangeMetrics(
    d,
    monthKey + "-01",
    monthKey + "-" + String(cutoffDay).padStart(2, "0"),
  );
}
function metricDelta(current: number, previous: number) {
  if (!previous) return current ? null : 0;
  return ((current - previous) / Math.abs(previous)) * 100;
}
function ComparisonBadge({
  value,
  label,
  previousValue,
  previousPeriod,
}: {
  value: number | null;
  label: string;
  previousValue?: string;
  previousPeriod?: string;
}) {
  if (value === null)
    return (
      <span className="metricDelta neutral">
        <Sparkles /> Sem base anterior
      </span>
    );
  const positive = value >= 0;
  return (
    <span
      className={"metricDelta metricDeltaInteractive " + (positive ? "positive" : "negative")}
      tabIndex={0}
      role="button"
      aria-label={
        previousValue
          ? `Comparativo. Período anterior: ${previousValue}`
          : "Comparativo com período anterior"
      }
    >
      {positive ? <TrendingUp /> : <TrendingDown />}
      {Math.abs(value).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%
      <span>{label}</span>
      {previousValue ? (
        <span className="metricPreviousTooltip">
          <small>Período anterior</small>
          <b>{previousValue}</b>
          {previousPeriod ? <em>{previousPeriod}</em> : null}
        </span>
      ) : null}
    </span>
  );
}

function PeriodSelector({
  monthKey,
  setMonthKey,
  customStart,
  customEnd,
  setCustomStart,
  setCustomEnd,
  onPeriodChange,
}: {
  monthKey: string;
  setMonthKey: (value: string) => void;
  customStart: string;
  customEnd: string;
  setCustomStart: (value: string) => void;
  setCustomEnd: (value: string) => void;
  onPeriodChange?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  const hasCustom = Boolean(customStart);
  const defaultStart = monthKey + "-01";
  const defaultEnd =
    monthKey === today().slice(0, 7)
      ? monthKey + "-" + String(periodCutoffDay(monthKey)).padStart(2, "0")
      : monthKey + "-" + String(monthDays(monthKey)).padStart(2, "0");

  function changeMonth(delta: number) {
    const next = shiftMonthKey(monthKey, delta);
    setMonthKey(next);
    setCustomStart("");
    setCustomEnd("");
    setDraftStart("");
    setDraftEnd("");
    setOpen(false);
    onPeriodChange?.();
  }
  function toggleCalendar() {
    setOpen((current) => {
      const next = !current;
      if (next) {
        setDraftStart(customStart || defaultStart);
        setDraftEnd(customEnd || (customStart ? customStart : defaultEnd));
      }
      return next;
    });
  }

  return (
    <div className="periodSelectorWrap">
      <div className="monthPicker workspaceMonthPicker">
        <button type="button" onClick={() => changeMonth(-1)} aria-label="Mês anterior">
          <ChevronLeft />
        </button>
        <b>{periodMonthLabel(monthKey)}</b>
        <button type="button" onClick={() => changeMonth(1)} aria-label="Próximo mês">
          <ChevronRight />
        </button>
      </div>
      <button
        type="button"
        className={"calendarFilterButton" + (hasCustom ? " active" : "")}
        onClick={toggleCalendar}
        title="Filtrar por data ou período"
        aria-label="Filtrar por data ou período"
      >
        <CalendarDays />
      </button>
      {open ? (
        <div className="dateRangePopover">
          <strong>Filtrar por data ou período</strong>
          <label>
            <span>Data inicial</span>
            <DateInput
              value={draftStart}
              onChange={(event) => {
                const value = event.target.value;
                setDraftStart(value);
                if (draftEnd && value > draftEnd) setDraftEnd(value);
              }}
            />
          </label>
          <label>
            <span>Data final</span>
            <DateInput
              min={draftStart || undefined}
              value={draftEnd}
              onChange={(event) => setDraftEnd(event.target.value)}
            />
          </label>
          <small>
            O mês selecionado já aparece preenchido. Para consultar um único dia,
            escolha a mesma data no início e no fim.
          </small>
          <div className="dateRangeActions">
            <button
              type="button"
              onClick={() => {
                setCustomStart("");
                setCustomEnd("");
                setDraftStart(defaultStart);
                setDraftEnd(defaultEnd);
                setOpen(false);
                onPeriodChange?.();
              }}
            >
              Limpar
            </button>
            <button
              type="button"
              className="primary"
              disabled={!draftStart}
              onClick={() => {
                const safeEnd =
                  draftEnd && draftEnd >= draftStart ? draftEnd : draftStart;
                setCustomStart(draftStart);
                setCustomEnd(safeEnd);
                setOpen(false);
                onPeriodChange?.();
              }}
            >
              Aplicar
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

type HealthFactor = { key: string; label: string; score: number; weight: number; detail: string };

/** Interpola uma nota (0–100) a partir de pontos (valor → nota), em ordem crescente de valor. */
function scoreFromPoints(value: number, points: [number, number][]) {
  if (!Number.isFinite(value)) return 0;
  if (value <= points[0][0]) return points[0][1];
  for (let index = 1; index < points.length; index++) {
    const [x1, y1] = points[index];
    const [x0, y0] = points[index - 1];
    if (value <= x1) return y0 + ((value - x0) / (x1 - x0)) * (y1 - y0);
  }
  return points[points.length - 1][1];
}

const HEALTH_ZONES = [
  { max: 19, key: "critical", label: "Crítico" },
  { max: 39, key: "bad", label: "Ruim" },
  { max: 59, key: "moderate", label: "Moderado" },
  { max: 79, key: "good", label: "Bom" },
  { max: 100, key: "great", label: "Ótimo" },
] as const;

/**
 * Saúde da empresa no período, comparada com todo o histórico (todos os meses
 * fechados anteriores ao período), e não só com o mês anterior.
 */
function companyHealth(d: D, rangeStart: string, rangeEnd: string, fullMetrics: PeriodMetrics) {
  const now = today();
  const effectiveEnd = rangeEnd > now ? now : rangeEnd;
  const days = Math.max(1, (daysSince(rangeStart, effectiveEnd) ?? 0) + 1);
  // A operação de decantes é medida sem os perfumes lacrados (eles lançam só o
  // lucro, com margem de 100%, e distorceriam a margem e o ritmo).
  const ops: D = { ...d, sales: d.sales.filter((sale) => !sale.sealedResale) };
  const metrics = rangeMetrics(ops, rangeStart, rangeEnd);

  // Meses fechados antes do período (até 24), com vendas.
  const firstSale = d.sales
    .filter((sale) => sale.status !== "cancelled" && !isHistoricalSale(sale) && sale.date)
    .map((sale) => sale.date.slice(0, 7))
    .sort()[0];
  const history: { month: string; daily: number; dailyOrders: number; margin: number; gross: number }[] = [];
  if (firstSale) {
    let month = shiftMonthKey(rangeStart.slice(0, 7), -1);
    for (let guard = 0; guard < 24 && month >= firstSale; guard++) {
      const monthMetrics = rangeMetrics(ops, `${month}-01`, `${month}-${String(monthDays(month)).padStart(2, "0")}`);
      if (monthMetrics.gross > 0) {
        history.push({
          month,
          daily: monthMetrics.gross / monthDays(month),
          dailyOrders: monthMetrics.orders / monthDays(month),
          margin: monthMetrics.margin,
          gross: monthMetrics.gross,
        });
      }
      month = shiftMonthKey(month, -1);
    }
  }
  const medianOf = (values: number[]) => median(values) ?? 0;
  const histDaily = medianOf(history.map((item) => item.daily));
  const histOrders = medianOf(history.map((item) => item.dailyOrders));
  const histMargin = medianOf(history.map((item) => item.margin));
  const recent = history.slice(0, 3);
  const older = history.slice(3, 6);
  const avg = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
  // Ritmo do período com "amortecimento": nos primeiros dias, poucas vendas fariam a
  // média diária disparar e depois despencar. Somamos 7 dias no ritmo típico da loja,
  // então cada venda nova só aumenta a nota de faturamento e de pedidos.
  const PRIOR_DAYS = histDaily > 0 ? 7 : 0;
  const dailyRevenue = (metrics.gross + histDaily * PRIOR_DAYS) / (days + PRIOR_DAYS);
  const dailyOrders = (metrics.orders + histOrders * PRIOR_DAYS) / (days + PRIOR_DAYS);

  const factors: HealthFactor[] = [];
  const pct = (value: number) => `${(value * 100).toFixed(0)}%`;

  // 1) Faturamento por dia comparado à mediana de todos os meses anteriores.
  const revenueRatio = histDaily > 0 ? dailyRevenue / histDaily : metrics.gross > 0 ? 1 : 0;
  factors.push({
    key: "revenue",
    label: "Faturamento x histórico",
    weight: 30,
    score: scoreFromPoints(revenueRatio, [[0.3, 0], [0.6, 30], [0.8, 55], [1, 75], [1.25, 100]]),
    detail: histDaily > 0 ? `${pct(revenueRatio)} da média diária dos meses anteriores` : "primeiro mês com vendas",
  });

  // 2) Margem: valor absoluto e comparação com a margem típica da loja.
  const marginAbsolute = scoreFromPoints(metrics.margin, [[0, 0], [10, 35], [20, 60], [30, 85], [40, 100]]);
  const marginRelative = history.length
    ? scoreFromPoints(metrics.margin - histMargin, [[-15, 0], [-8, 30], [-3, 60], [0, 75], [5, 100]])
    : marginAbsolute;
  factors.push({
    key: "margin",
    label: "Margem",
    weight: 25,
    score: (marginAbsolute + marginRelative) / 2,
    detail: `${metrics.margin.toFixed(1).replace(".", ",")}%${history.length ? ` (típica: ${histMargin.toFixed(1).replace(".", ",")}%)` : ""}`,
  });

  // 3) Volume de pedidos por dia comparado ao histórico.
  const ordersRatio = histOrders > 0 ? dailyOrders / histOrders : metrics.orders > 0 ? 1 : 0;
  factors.push({
    key: "orders",
    label: "Pedidos x histórico",
    weight: 15,
    score: scoreFromPoints(ordersRatio, [[0.3, 0], [0.6, 30], [0.8, 55], [1, 75], [1.25, 100]]),
    detail: histOrders > 0 ? `${pct(ordersRatio)} do ritmo de pedidos dos meses anteriores` : `${metrics.orders} pedido(s)`,
  });

  // 4) Tendência: últimos 3 meses fechados contra os 3 anteriores.
  const trendRatio = recent.length && older.length ? avg(recent.map((item) => item.daily)) / Math.max(0.01, avg(older.map((item) => item.daily))) : 1;
  factors.push({
    key: "trend",
    label: "Tendência (3 meses)",
    weight: 10,
    score: older.length ? scoreFromPoints(trendRatio, [[0.6, 0], [0.85, 40], [1, 70], [1.15, 100]]) : 70,
    detail: older.length ? `${trendRatio >= 1 ? "+" : ""}${((trendRatio - 1) * 100).toFixed(0)}% contra os 3 meses anteriores` : "histórico curto",
  });

  // 5) Recebimento: quanto do período já entrou e quanto está vencido na carteira.
  const receivedRatio = metrics.gross ? metrics.paid / metrics.gross : 1;
  const overdue = d.sales
    .filter((sale) => sale.status !== "cancelled" && !isMarketplaceSale(sale) && sale.paid < sale.total)
    .reduce((sum, sale) => {
      const late = (sale.installments || []).length
        ? (sale.installments || []).some((item) => !item.paid && item.date && item.date < now)
        : Boolean(sale.dueDate) && sale.dueDate! < now;
      return late ? sum + amountDue(sale) : sum;
    }, 0);
  const monthlyBase = Math.max(1, histDaily * 30 || metrics.gross);
  const overdueRatio = overdue / monthlyBase;
  // Só o que está vencido pesa: venda nova "a receber" dentro do prazo é normal.
  factors.push({
    key: "receivables",
    label: "Recebimento",
    weight: 10,
    score: scoreFromPoints(-overdueRatio, [[-0.3, 0], [-0.15, 40], [-0.05, 80], [0, 100]]),
    detail: `${brl(overdue)} vencido (${pct(overdueRatio)} de um mês típico) · ${pct(receivedRatio)} do período já recebido`,
  });

  // 6) Resultado operacional do período.
  factors.push({
    key: "result",
    label: "Resultado do período",
    weight: 10,
    score: fullMetrics.profit > 0 ? 100 : fullMetrics.profit === 0 ? 50 : 0,
    detail: `lucro estimado de ${brl(fullMetrics.profit)}`,
  });

  let score = fullMetrics.gross
    ? Math.round(factors.reduce((sum, factor) => sum + factor.score * factor.weight, 0) / 100)
    : 0;
  // Travas: um período muito abaixo do histórico ou no prejuízo não fica "bom".
  if (histDaily > 0 && revenueRatio < 0.4) score = Math.min(score, 19);
  else if (histDaily > 0 && revenueRatio < 0.6) score = Math.min(score, 39);
  if (fullMetrics.profit < 0) score = Math.min(score, 39);
  score = Math.max(0, Math.min(100, score));
  const zone = HEALTH_ZONES.find((item) => score <= item.max) || HEALTH_ZONES[HEALTH_ZONES.length - 1];
  return { score, zone, factors, months: history.length };
}

function HealthGauge({
  d,
  rangeStart,
  rangeEnd,
  metrics,
}: {
  d: D;
  rangeStart: string;
  rangeEnd: string;
  metrics: PeriodMetrics;
}) {
  const health = useMemo(() => companyHealth(d, rangeStart, rangeEnd, metrics), [d, rangeStart, rangeEnd, metrics]);
  const [showFactors, setShowFactors] = useState(false);
  const hasData = metrics.gross > 0;
  const status = hasData ? health.zone.label : "Sem dados";
  const rotation = hasData ? (health.score / 100) * 180 : 0;
  const segments = ["critical", "bad", "moderate", "good", "great"];
  return (
    <div className="panel companyHealthPanel">
      <div className="panelHeading healthPanelHeading">
        <div>
          <span className="eyebrow">Saúde da empresa</span>
          <h2>Indicador do período</h2>
          <p>
            Faturamento, margem, pedidos, tendência e recebimento, comparados com{" "}
            {health.months ? `os ${health.months} mês(es) anteriores com vendas` : "o histórico"}.
          </p>
        </div>
      </div>

      <div className="healthGaugeOnly" aria-label={`Saúde da empresa: ${health.score} de 100, ${status}`}>
        <svg className="healthGaugeSvg" viewBox="0 0 320 190" role="img">
          <path className="healthGaugeTrack" d="M 40 160 A 120 120 0 0 1 280 160" pathLength="100" />
          {segments.map((segment, index) => (
            <path
              key={segment}
              className={"healthGaugeZone zone-" + segment}
              d="M 40 160 A 120 120 0 0 1 280 160"
              pathLength="100"
              strokeDasharray="20 80"
              strokeDashoffset={-index * 20}
            />
          ))}
          <g className="healthGaugeNeedle" style={{ transform: `rotate(${Math.max(0, Math.min(180, rotation))}deg)` }}>
            <line x1="160" y1="160" x2="57" y2="160" />
          </g>
          <circle className="healthGaugeHub" cx="160" cy="160" r="8" />
          <text className="healthGaugeLabel left" x="42" y="184">CRÍTICO</text>
          <text className="healthGaugeLabel middle" x="160" y="184">MODERADO</text>
          <text className="healthGaugeLabel right" x="278" y="184">ÓTIMO</text>
        </svg>
        <div className={"healthGaugeScore zone-text-" + (hasData ? health.zone.key : "none")}>
          <b>{health.score}</b>
          <span>{status}</span>
        </div>
      </div>
      {hasData ? (
        <div className="healthFactors">
          <button type="button" className="healthFactorsToggle" onClick={() => setShowFactors((value) => !value)}>
            {showFactors ? "Esconder" : "Ver"} o que compõe a nota
          </button>
          {showFactors ? (
            <ul>
              {health.factors.map((factor) => (
                <li key={factor.key}>
                  <span>
                    <b>{factor.label}</b>
                    <small>{factor.detail}</small>
                  </span>
                  <em className={"zone-text-" + (HEALTH_ZONES.find((item) => Math.round(factor.score) <= item.max)?.key || "great")}>
                    {Math.round(factor.score)}
                  </em>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function OrderSummaryChart({ sales }: { sales: V[] }) {
  const activeSales = sales.filter(
    (sale) =>
      sale.status !== "cancelled" &&
      !isNoCost(sale) &&
      !isHistoricalSale(sale),
  );
  const directOrders = activeSales.filter((sale) => !isMarketplaceSale(sale)).length;
  const tiktokOrders = activeSales.filter(
    (sale) => sale.marketplace === "TikTok Shop",
  ).length;
  const shopeeOrders = activeSales.filter(
    (sale) => sale.marketplace === "Shopee",
  ).length;
  const cancelledOrders = sales.filter((sale) => sale.status === "cancelled").length;
  const total = directOrders + tiktokOrders + shopeeOrders;
  const pct = (value: number) => (total ? Math.round((value / total) * 100) : 0);
  const segments = [
    { label: "Venda direta", value: directOrders, color: "var(--chart-order-direct)" },
    { label: "TikTok Shop", value: tiktokOrders, color: "var(--chart-order-tiktok)" },
    { label: "Shopee", value: shopeeOrders, color: "var(--chart-order-shopee)" },
  ];
  return (
    <div className="panel dashboardMetricPanel orderOriginSummary">
      <div className="dashboardMiniHeader">
        <h2>Resumo dos pedidos</h2>
        <p>Distribuição dos pedidos válidos no período.</p>
      </div>

      <div className="dashboardMiniVisual">
        <InteractiveDonutChart
          segments={segments}
          centerTop="Total"
          centerBottom={`${total} pedidos`}
          className="sideInteractiveDonut"
          infoPrefix="Origem"
        />
      </div>

      <div className="dashboardMiniLegend orderOriginLegend">
        <p className="direct">
          <span className="orderOriginText"><strong>Venda direta</strong><small>{pct(directOrders)}%</small></span>
          <b>{directOrders} pedido{directOrders === 1 ? "" : "s"}</b>
        </p>
        <p className="tiktok">
          <span className="orderOriginText"><strong>TikTok Shop</strong><small>{pct(tiktokOrders)}%</small></span>
          <b>{tiktokOrders} pedido{tiktokOrders === 1 ? "" : "s"}</b>
        </p>
        <p className="shopee">
          <span className="orderOriginText"><strong>Shopee</strong><small>{pct(shopeeOrders)}%</small></span>
          <b>{shopeeOrders} pedido{shopeeOrders === 1 ? "" : "s"}</b>
        </p>
        {cancelledOrders ? (
          <p className="cancelled">
            <span className="orderOriginText"><strong>Cancelados</strong><small>fora do total</small></span>
            <b>{cancelledOrders} pedido{cancelledOrders === 1 ? "" : "s"}</b>
          </p>
        ) : null}
      </div>
    </div>
  );
}

function CategoryChart({ d, sales }: { d: D; sales: V[] }) {
  const categories = ["Nicho", "Árabe", "Designer"].map((category) => ({
    category,
    value: sales.reduce(
      (sum, sale) =>
        sum +
        sale.items
          .filter(
            (item) =>
              d.products.find((product) => product.id === item.productId)?.category ===
              category,
          )
          .reduce((itemSum, item) => itemSum + item.ml, 0),
      0,
    ),
  }));
  const total = categories.reduce((sum, item) => sum + item.value, 0);
  return (
    <div className="panel dashboardMetricPanel categories">
      <div className="dashboardMiniHeader">
        <h2>Vendas por categoria</h2>
        <p>Distribuição dos mls vendidos no período.</p>
      </div>

      <div className="dashboardMiniVisual">
        <InteractiveDonutChart
          segments={categories.map((item) => ({
            label: item.category,
            value: item.value,
            color:
              item.category === "Nicho"
                ? "var(--chart-category-niche)"
                : item.category === "Árabe"
                  ? "var(--chart-category-arabic)"
                  : "var(--chart-category-designer)",
          }))}
          centerTop="Total vendido"
          centerBottom={`${total.toLocaleString("pt-BR")}mls`}
          className="sideInteractiveDonut"
          infoPrefix="Categoria"
        />
      </div>

      <div className="dashboardMiniLegend categoryLegend categoryPercentLegend">
        {categories.map((item) => {
          const percentage = total ? Math.round((item.value / total) * 100) : 0;
          return (
            <div
              key={item.category}
              className={item.category
                .toLowerCase()
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")}
            >
              <span className="categoryPercentText">
                <strong>{item.category}</strong>
                <small>{percentage}%</small>
              </span>
              <b className="categorySoldMl">
                {item.value.toLocaleString("pt-BR")} ml vendidos
              </b>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RegionChart({
  d,
  set,
  sales,
}: {
  d: D;
  set: any;
  sales: V[];
}) {
  const [selectedRegion, setSelectedRegion] = useState<
    Exclude<BrazilRegion, "Não informado"> | null
  >(null);
  const [unidentifiedOpen, setUnidentifiedOpen] = useState(false);
  const [editingSaleId, setEditingSaleId] = useState<number | null>(null);

  const regionColors: Record<BrazilRegion, string> = {
    Norte: "#32bf8a",
    Nordeste: "#ef6670",
    "Centro-Oeste": "#54c7d4",
    Sudeste: "var(--accent)",
    Sul: "#8b5cf6",
    "Não informado": "#8f98a8",
  };

  const directSales = sales.filter(
    (sale) =>
      sale.status !== "cancelled" &&
      !isNoCost(sale) &&
      !isMarketplaceSale(sale),
  );

  function saleState(sale: V) {
    const client = d.clients.find((item) => item.id === sale.clientId);
    return (
      client?.state ||
      client?.addresses?.find((address) => address.state)?.state ||
      ""
    )
      .trim()
      .toUpperCase();
  }

  const regions: BrazilRegion[] = [
    "Norte",
    "Nordeste",
    "Centro-Oeste",
    "Sudeste",
    "Sul",
    "Não informado",
  ];

  const rows = regions
    .map((region) => {
      const regionSales = directSales.filter(
        (sale) => brazilRegion(saleState(sale)) === region,
      );
      const revenue = regionSales.reduce(
        (sum, sale) => sum + Math.max(0, Number(sale.total) || 0),
        0,
      );
      return { region, revenue, orders: regionSales.length, sales: regionSales };
    })
    .sort(
      (a, b) =>
        b.revenue - a.revenue ||
        b.orders - a.orders ||
        regions.indexOf(a.region) - regions.indexOf(b.region),
    );

  const total = rows.reduce((sum, item) => sum + item.revenue, 0);
  const unidentifiedSales =
    rows.find((item) => item.region === "Não informado")?.sales || [];

  const selectedRegionRow = selectedRegion
    ? rows.find((item) => item.region === selectedRegion)
    : undefined;

  const stateRows = selectedRegion
    ? BRAZIL_REGION_STATES[selectedRegion]
        .map((state, index) => {
          const stateSales = directSales.filter(
            (sale) => saleState(sale) === state,
          );
          const revenue = stateSales.reduce(
            (sum, sale) => sum + Math.max(0, Number(sale.total) || 0),
            0,
          );
          return {
            state,
            revenue,
            orders: stateSales.length,
            color: REGION_STATE_COLORS[index % REGION_STATE_COLORS.length],
          };
        })
        .sort((a, b) => b.revenue - a.revenue || b.orders - a.orders)
    : [];

  const selectedTotal = stateRows.reduce((sum, item) => sum + item.revenue, 0);

  function chooseRegion(region: BrazilRegion) {
    if (region === "Não informado") {
      setEditingSaleId(null);
      setUnidentifiedOpen(true);
      return;
    }
    setSelectedRegion(region);
  }

  function updateClientState(sale: V, nextState: string) {
    if (!sale.clientId) return;
    set((current: D) => ({
      ...current,
      clients: current.clients.map((client) => {
        if (client.id !== sale.clientId) return client;
        const addresses = (client.addresses || []).length
          ? client.addresses.map((address, index) =>
              index === 0 ? { ...address, state: nextState } : address,
            )
          : client.addresses;
        return {
          ...client,
          state: nextState,
          addresses,
        };
      }),
    }));
    setEditingSaleId(null);
  }

  return (
    <>
      <div className="panel dashboardMetricPanel regionSalesPanel">
        <div className="dashboardMiniHeader regionSalesHeader">
          <div>
            <h2>
              {selectedRegion
                ? `Vendas — ${selectedRegion}`
                : "Vendas por região"}
            </h2>
            <p>
              {selectedRegion
                ? "Participação dos estados dentro da região selecionada."
                : "Distribuição do faturamento pelas regiões do Brasil."}
            </p>
          </div>
          {selectedRegion ? (
            <button
              type="button"
              className="secondary regionBackButton"
              onClick={() => setSelectedRegion(null)}
            >
              <ChevronLeft /> Voltar às regiões
            </button>
          ) : null}
        </div>

        <div className="dashboardMiniVisual">
          <InteractiveDonutChart
            segments={
              selectedRegion
                ? stateRows.map((item) => ({
                    label: item.state,
                    value: item.revenue,
                    color: item.color,
                  }))
                : rows.map((item) => ({
                    label: item.region,
                    value: item.revenue,
                    color: regionColors[item.region],
                  }))
            }
            centerTop={selectedRegion ? selectedRegion : "Faturamento"}
            centerBottom={brl(selectedRegion ? selectedTotal : total)}
            className="sideInteractiveDonut"
            infoPrefix={selectedRegion ? "Estado" : "Região"}
          />
        </div>

        <div className="dashboardMiniLegend regionLegend">
          {(selectedRegion
            ? stateRows
            : rows.filter(
                // "Não informado" só aparece quando há venda sem estado.
                (item) => item.region !== "Não informado" || item.revenue > 0 || item.orders > 0,
              )
          ).map((item) => {
            const isState = "state" in item;
            const label = isState ? item.state : item.region;
            const value = item.revenue;
            const comparisonTotal = selectedRegion ? selectedTotal : total;
            const percentage = comparisonTotal
              ? Math.round((value / comparisonTotal) * 100)
              : 0;
            const color = isState ? item.color : regionColors[item.region];
            // Regiões/estados sem venda ficam apagados e sem clique.
            const empty = !value && !item.orders;
            return selectedRegion || empty ? (
              <div
                key={label}
                className={
                  "regionLegendStaticRow" + (empty ? " regionLegendEmpty" : "")
                }
              >
                <span>
                  <i style={{ background: color }} />
                  <strong>{label}</strong>
                  <small>{percentage}%</small>
                </span>
                <b>{brl(value)}</b>
                {empty && !selectedRegion ? <em className="regionLegendChevronSpace" aria-hidden="true" /> : null}
              </div>
            ) : (
              <button
                type="button"
                key={label}
                className="regionLegendButton"
                onClick={() => chooseRegion(item.region)}
              >
                <span>
                  <i style={{ background: color }} />
                  <strong>{label}</strong>
                  <small>{percentage}%</small>
                </span>
                <b>{brl(value)}</b>
                <ChevronRight />
              </button>
            );
          })}
        </div>

      </div>

      {unidentifiedOpen ? (
        <div className="overlay">
          <div className="systemDialog unidentifiedRegionDialog">
            <header>
              <div>
                <small>VENDAS POR REGIÃO</small>
                <h2>Vendas sem estado identificado</h2>
                <p>
                  Defina a UF do cliente sem sair deste box. Ao salvar, o
                  gráfico será atualizado automaticamente.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setUnidentifiedOpen(false);
                  setEditingSaleId(null);
                }}
                aria-label="Fechar vendas sem estado"
              >
                <X />
              </button>
            </header>

            <div className="unidentifiedRegionList">
              {unidentifiedSales.map((sale) => {
                const client = d.clients.find(
                  (item) => item.id === sale.clientId,
                );
                const editing = editingSaleId === sale.id;
                return (
                  <article className="unidentifiedRegionSale" key={sale.id}>
                    <div className="unidentifiedRegionSaleMain">
                      <div>
                        <strong>{saleCustomer(sale, d)}</strong>
                        <small>
                          Pedido #{orderNo(sale.id)} · {dateBR(sale.date)} ·{" "}
                          {brl(sale.total)}
                        </small>
                        {client?.city ? (
                          <small>{client.city} · estado não informado</small>
                        ) : (
                          <small>Estado do cliente não informado</small>
                        )}
                      </div>
                      {sale.clientId ? (
                        <button
                          type="button"
                          className={editing ? "secondary active" : "secondary"}
                          onClick={() =>
                            setEditingSaleId((current) =>
                              current === sale.id ? null : sale.id,
                            )
                          }
                        >
                          <MapPin /> Definir estado
                        </button>
                      ) : (
                        <span className="unidentifiedRegionNoClient">
                          Cliente não vinculado
                        </span>
                      )}
                    </div>

                    {editing ? (
                      <div className="unidentifiedStateGrid">
                        {BRAZIL_STATES.map((state) => (
                          <button
                            type="button"
                            key={state}
                            onClick={() => updateClientState(sale, state)}
                          >
                            {state}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </article>
                );
              })}

              {!unidentifiedSales.length ? (
                <div className="unidentifiedRegionEmpty">
                  <Check />
                  <strong>Todas as vendas estão identificadas.</strong>
                  <span>
                    Não há vendas diretas sem estado do cliente neste período.
                  </span>
                </div>
              ) : null}
            </div>

            <footer className="unidentifiedRegionFooter">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setUnidentifiedOpen(false);
                  setEditingSaleId(null);
                }}
              >
                Fechar
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </>
  );
}

function PartnerRanking({
  d,
  start,
  end,
}: {
  d: D;
  start: string;
  end: string;
}) {
  const [metric, setMetric] = useState<"revenue" | "orders" | "ticket">(
    "revenue",
  );
  const sales = d.sales.filter(
    (sale) =>
      sale.status !== "cancelled" &&
      !isNoCost(sale) &&
      dateInRange(sale.date, start, end),
  );
  const partners = d.teamMembers.filter(
    (member) => member.role === "partner" && member.active !== false,
  );
  const ranking = partners
    .map((partner, index) => {
      const partnerSales = sales.filter(
        (sale) => sale.sellerId === partner.id && !isMarketplaceSale(sale),
      );
      const revenue = partnerSales.reduce(
        (sum, sale) => sum + Math.max(0, Number(sale.total) || 0),
        0,
      );
      const orders = partnerSales.length;
      const ticket = orders ? revenue / orders : 0;
      const value =
        metric === "revenue" ? revenue : metric === "orders" ? orders : ticket;
      return { partner, revenue, orders, ticket, value, index };
    })
    .sort(
      (a, b) =>
        b.value - a.value ||
        b.revenue - a.revenue ||
        a.index - b.index,
    );
  const max = Math.max(1, ...ranking.map((item) => item.value));
  const formatMetric = (item: (typeof ranking)[number]) =>
    metric === "revenue"
      ? brl(item.revenue)
      : metric === "orders"
        ? `${item.orders} pedido${item.orders === 1 ? "" : "s"}`
        : brl(item.ticket);

  return (
    <div className="panel dashboardMetricPanel partnerRankingPanel">
      <div className="dashboardMiniHeader">
        <h2>Ranking de sócios</h2>
        <p>Vendas atribuídas a cada sócio no período.</p>
      </div>
      <div className="groupRankingMetricButtons" role="group" aria-label="Classificar ranking de sócios">
        <button type="button" className={metric === "revenue" ? "active" : ""} onClick={() => setMetric("revenue")}>Faturamento</button>
        <button type="button" className={metric === "orders" ? "active" : ""} onClick={() => setMetric("orders")}>Pedidos</button>
        <button type="button" className={metric === "ticket" ? "active" : ""} onClick={() => setMetric("ticket")}>Ticket médio</button>
      </div>
      <div className="leadRankingList partnerRankingList">
        {ranking.map((item, index) => (
          <div key={item.partner.id}>
            <span className="leadRankPosition">{index + 1}º</span>
            <div className="leadRankContent">
              <span>
                <strong>{item.partner.name}</strong>
                <b>{formatMetric(item)}</b>
              </span>
              <i>
                <em
                  style={{
                    width: `${item.value ? Math.max(5, (item.value / max) * 100) : 0}%`,
                  }}
                />
              </i>
              <small>
                {brl(item.revenue)} · {item.orders} pedido
                {item.orders === 1 ? "" : "s"}
              </small>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function LeadRanking({ d, start, end }: { d: D; start: string; end: string }) {
  const [includeMarketplaces, setIncludeMarketplaces] = useState(false);
  const [metric, setMetric] = useState<"revenue" | "orders" | "ticket">("revenue");

  const sourceOfSale = (sale: V): LeadSource | undefined => {
    if (sale.marketplace === "TikTok Shop") return "TikTok";
    if (sale.marketplace === "Shopee") return "Shopee";
    return d.clients.find((client) => client.id === sale.clientId)?.leadSource;
  };

  const sales = d.sales.filter(
    (sale) =>
      sale.status !== "cancelled" &&
      !isNoCost(sale) &&
      dateInRange(sale.date, start, end),
  );

  const sources: LeadSource[] = includeMarketplaces
    ? ["Grupo 1", "Grupo 2", "Grupo 3", "TikTok", "Shopee"]
    : ["Grupo 1", "Grupo 2", "Grupo 3"];

  const ranking = sources
    .map((source, index) => {
      const sourceSales = sales.filter((sale) => sourceOfSale(sale) === source);
      const revenue = sourceSales.reduce(
        (sum, sale) => sum + Math.max(0, Number(sale.total || 0)),
        0,
      );
      const orders = sourceSales.length;
      const ticket = orders ? revenue / orders : 0;
      const value =
        metric === "revenue" ? revenue : metric === "orders" ? orders : ticket;
      return { source, revenue, orders, ticket, value, index };
    })
    // Grupo 1 e Grupo 2 aparecem sempre; os demais (Grupo 3, ainda inativo)
    // só entram no ranking quando já têm vendas registradas no período.
    .filter(
      (item) =>
        item.source === "Grupo 1" ||
        item.source === "Grupo 2" ||
        item.source === "TikTok" ||
        item.source === "Shopee" ||
        item.orders > 0,
    )
    .sort((a, b) => b.value - a.value || b.revenue - a.revenue || a.index - b.index);

  const max = Math.max(1, ...ranking.map((item) => item.value));
  const metricLabel =
    metric === "revenue"
      ? "Faturamento"
      : metric === "orders"
        ? "Pedidos"
        : "Ticket médio";
  const formatMetric = (item: (typeof ranking)[number]) =>
    metric === "revenue"
      ? brl(item.revenue)
      : metric === "orders"
        ? `${item.orders} pedido${item.orders === 1 ? "" : "s"}`
        : brl(item.ticket);

  return (
    <div className="panel dashboardMetricPanel leadRankingPanel">
      <div className="dashboardMiniHeader leadRankingHead">
        <div>
          <h2>Ranking de grupos</h2>
          <p>Performance comercial por origem no período.</p>
        </div>
        <button
          type="button"
          className={includeMarketplaces ? "active" : ""}
          onClick={() => setIncludeMarketplaces((value) => !value)}
        >
          {includeMarketplaces ? "Ocultar marketplaces" : "Incluir TikTok/Shopee"}
        </button>
      </div>

      <div className="leadRankingBody">
        <div className="groupRankingMetricButtons" role="group" aria-label="Classificar ranking de grupos">
          <button
            type="button"
            className={metric === "revenue" ? "active" : ""}
            onClick={() => setMetric("revenue")}
          >
            Faturamento
          </button>
          <button
            type="button"
            className={metric === "orders" ? "active" : ""}
            onClick={() => setMetric("orders")}
          >
            Pedidos
          </button>
          <button
            type="button"
            className={metric === "ticket" ? "active" : ""}
            onClick={() => setMetric("ticket")}
          >
            Ticket médio
          </button>
        </div>

        <div className="leadRankingList">
          {ranking.map((item, index) => (
            <div key={item.source}>
              <span className="leadRankPosition">{index + 1}º</span>
              <div className="leadRankContent">
                <span>
                  <strong>{item.source}</strong>
                  <b>{formatMetric(item)}</b>
                </span>
                <i>
                  <em style={{ width: `${item.value ? Math.max(5, (item.value / max) * 100) : 0}%` }} />
                </i>
                <small>
                  {brl(item.revenue)} · {item.orders} pedido{item.orders === 1 ? "" : "s"} ·
                  ticket {brl(item.ticket)}
                </small>
              </div>
            </div>
          ))}
        </div>
      </div>
      <small className="leadRankingReset">
        Critério atual: {metricLabel}. O ranking acompanha o período selecionado.
      </small>
    </div>
  );
}

function Dash({ d, set }: { d: D; set: any }) {
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [stockReportEditOpen, setStockReportEditOpen] = useState(false);
  const [stockReportDraft, setStockReportDraft] = useState<number[]>([]);
  // Contagem física digitada no editor, por insumo (vazio = sem alteração).
  const [stockQtyDraft, setStockQtyDraft] = useState<Record<number, string>>({});
  const [stockQtyError, setStockQtyError] = useState("");
  const [monthKey, setMonthKey] = useState(today().slice(0, 7));
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const currentMonth = today().slice(0, 7);
  const cutoff = periodCutoffDay(monthKey);
  const defaultStart = monthKey + "-01";
  const defaultEnd = monthKey + "-" + String(cutoff).padStart(2, "0");
  const customRange = Boolean(customStart);
  const rangeStart = customStart || defaultStart;
  const rangeEnd =
    customStart && customEnd && customEnd >= customStart
      ? customEnd
      : customStart || defaultEnd;
  const metrics = rangeMetrics(d, rangeStart, rangeEnd);
  const activeSales = metrics.sales;
  const periodSales = d.sales.filter(
    (sale) => !isHistoricalSale(sale) && dateInRange(sale.date, rangeStart, rangeEnd),
  );
  const [previousStart, previousEnd] = customRange
    ? previousEquivalentRange(rangeStart, rangeEnd)
    : (() => {
        const previousMonth = shiftMonthKey(monthKey, -1);
        return [
          previousMonth + "-01",
          previousMonth +
            "-" +
            String(Math.min(cutoff, monthDays(previousMonth))).padStart(2, "0"),
        ] as const;
      })();
  const samePeriodMetrics = rangeMetrics(d, previousStart, previousEnd);
  // No começo do mês, os mesmos dias do mês anterior podem não ter vendas. Nesse caso
  // a comparação usa o ritmo do mês anterior inteiro, proporcional aos dias corridos.
  const previousMonthKey = shiftMonthKey(monthKey, -1);
  const fullPreviousMonth = rangeMetrics(
    d,
    previousMonthKey + "-01",
    previousMonthKey + "-" + String(monthDays(previousMonthKey)).padStart(2, "0"),
  );
  const usePreviousPace =
    !customRange && samePeriodMetrics.orders === 0 && fullPreviousMonth.orders > 0;
  const paceFactor = cutoff / monthDays(previousMonthKey);
  const previousMetrics: PeriodMetrics = usePreviousPace
    ? {
        ...fullPreviousMonth,
        gross: fullPreviousMonth.gross * paceFactor,
        paid: fullPreviousMonth.paid * paceFactor,
        profit: fullPreviousMonth.profit * paceFactor,
        orders: fullPreviousMonth.orders * paceFactor,
        bottles: fullPreviousMonth.bottles * paceFactor,
        apcs: fullPreviousMonth.apcs * paceFactor,
        ml: fullPreviousMonth.ml * paceFactor,
      }
    : samePeriodMetrics;
  const previousMonthName = periodMonthLabel(previousMonthKey).replace(/^./, (letter) =>
    letter.toUpperCase(),
  );
  const comparisonLabel = customRange
    ? "vs. período anterior"
    : usePreviousPace
      ? "vs. ritmo de " + previousMonthName
      : "vs. " + previousMonthName;
  const previousPeriodLabel = usePreviousPace
    ? `ritmo de ${previousMonthName} proporcional a ${cutoff} dia(s) (sem vendas em ${rangeLabel(previousStart, previousEnd)})`
    : rangeLabel(previousStart, previousEnd);
  const formatCount = (value: number) =>
    value.toLocaleString("pt-BR", { maximumFractionDigits: usePreviousPace ? 1 : 0 });
  // Valor médio por ml: só vendas com decantes (perfumes lacrados lançam só o lucro).
  const decantSales = activeSales.filter((sale) => sale.items.length > 0);
  const decantGross = decantSales.reduce((sum, sale) => sum + Math.max(0, sale.total), 0);
  const averagePerMl = metrics.ml > 0 ? decantGross / metrics.ml : 0;
  // Clientes que compraram pela primeira vez no período.
  const firstPurchaseByClient = new Map<number, string>();
  d.sales.forEach((sale) => {
    if (sale.status === "cancelled" || !sale.clientId || !sale.date) return;
    const current = firstPurchaseByClient.get(sale.clientId);
    if (!current || sale.date < current) firstPurchaseByClient.set(sale.clientId, sale.date);
  });
  const newClients = new Set(
    activeSales
      .filter((sale) => sale.clientId && (firstPurchaseByClient.get(sale.clientId) || "") >= rangeStart)
      .map((sale) => sale.clientId),
  ).size;
  const selectedSupplyIds = d.dashboardSupplyReportIds || [];
  const dashboardSupplies = d.supplies.filter((supply) =>
    selectedSupplyIds.includes(supply.id),
  );

  const daysInMonth = monthDays(monthKey);
  const chartKeys = customRange
    ? dateKeysBetween(rangeStart, rangeEnd)
    : Array.from(
        { length: daysInMonth },
        (_, index) => monthKey + "-" + String(index + 1).padStart(2, "0"),
      );
  const daily = chartKeys.map((key) =>
    activeSales
      .filter((sale) => sale.date === key)
      .reduce((sum, sale) => sum + Math.max(0, sale.total), 0),
  );
  const actualDays = customRange ? Math.max(1, chartKeys.length) : Math.max(1, cutoff);
  const avg = metrics.gross / actualDays;
  const displayValues = daily.map((value, index) =>
    !customRange && monthKey === currentMonth && index >= cutoff ? avg : value,
  );
  const displayedTotal = displayValues.reduce((sum, value) => sum + value, 0);
  const max = Math.max(avg, ...displayValues, 1);
  const projection =
    !customRange && monthKey === currentMonth ? avg * daysInMonth : metrics.gross;


  return (
    <>
      <div className="workspaceToolbar dashboardMonthToolbar">
        <div>
          <span className="eyebrow">Visão executiva</span>
          <h2>
            {customRange
              ? "Período personalizado"
              : periodMonthLabel(monthKey).replace(/^./, (letter) =>
                  letter.toUpperCase(),
                )}
          </h2>
          <p>Período: {rangeLabel(rangeStart, rangeEnd)}</p>
        </div>
        <PeriodSelector
          monthKey={monthKey}
          setMonthKey={setMonthKey}
          customStart={customStart}
          customEnd={customEnd}
          setCustomStart={setCustomStart}
          setCustomEnd={setCustomEnd}
          onPeriodChange={() => setSelectedDay(null)}
        />
      </div>

      <div className="executiveMetricGrid">
        <div className="metricCard metricBlue">
          <span>Faturamento</span>
          <b>{brl(metrics.gross)}</b>
          <small>{activeSales.length} pedido(s) no período</small>
          <ComparisonBadge
            value={metricDelta(metrics.gross, previousMetrics.gross)}
            label={comparisonLabel}
            previousValue={brl(previousMetrics.gross)}
            previousPeriod={previousPeriodLabel}
          />
        </div>
        <div className="metricCard metricViolet">
          <span>Pedidos</span>
          <b>{activeSales.length}</b>
          <small>
            {metrics.uniqueClients} cliente(s) únicos · {newClients} novo(s)
          </small>
          <ComparisonBadge
            value={metricDelta(activeSales.length, previousMetrics.orders)}
            label={comparisonLabel}
            previousValue={formatCount(previousMetrics.orders)}
            previousPeriod={previousPeriodLabel}
          />
        </div>
        <div className="metricCard metricGreen">
          <span>Lucro estimado</span>
          <b>{brl(metrics.profit)}</b>
          <small>Margem de {metrics.margin.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</small>
          <ComparisonBadge
            value={metricDelta(metrics.profit, previousMetrics.profit)}
            label={comparisonLabel}
            previousValue={brl(previousMetrics.profit)}
            previousPeriod={previousPeriodLabel}
          />
        </div>
        <div className="metricCard metricCyan">
          <span>Ticket médio</span>
          <b>{brl(metrics.ticket)}</b>
          <small>Valor médio por pedido</small>
          <ComparisonBadge
            value={metricDelta(metrics.ticket, previousMetrics.ticket)}
            label={comparisonLabel}
            previousValue={brl(previousMetrics.ticket)}
            previousPeriod={previousPeriodLabel}
          />
        </div>
        <div className="metricCard metricOrange">
          <span>Frascos vendidos</span>
          <b>{metrics.bottles}</b>
          <small>{metrics.apcs} APC(s) vendidos</small>
          <ComparisonBadge
            value={metricDelta(metrics.bottles, previousMetrics.bottles)}
            label={comparisonLabel}
            previousValue={`${formatCount(previousMetrics.bottles)} frasco(s) · ${formatCount(previousMetrics.apcs)} APC(s)`}
            previousPeriod={previousPeriodLabel}
          />
        </div>
        <div className="metricCard metricPink">
          <span>Volume vendido</span>
          <b>{metrics.ml.toLocaleString("pt-BR")} ml</b>
          <small>{brl(averagePerMl)} por ml vendido, em média</small>
          <ComparisonBadge
            value={metricDelta(metrics.ml, previousMetrics.ml)}
            label={comparisonLabel}
            previousValue={formatCount(previousMetrics.ml) + " ml"}
            previousPeriod={previousPeriodLabel}
          />
        </div>
      </div>



      <div className="dashboardTopGrid">
        <div className="panel chart dashboardRevenueChart">
          <h2>Faturamento consolidado + tendência</h2>
          <p>Passe o mouse ou toque em uma barra para ver o valor</p>
          <div className="stats">
            Média diária <b>{brl(avg)}</b> · Projeção/total do período <b>{brl(projection)}</b>
          </div>
          <div
            className={"bars" + (selectedDay !== null ? " hasSelection" : "")}
            style={{
              gridTemplateColumns: `repeat(${Math.max(1, chartKeys.length)}, minmax(0, 1fr))`,
            }}
          >
            {displayValues.map((value, index) => {
              const percentage = displayedTotal
                ? Math.round((value / displayedTotal) * 100)
                : 0;
              const future =
                !customRange && monthKey === currentMonth && index >= cutoff;
              return (
                <button
                  key={chartKeys[index]}
                  className={selectedDay === index ? "selected" : ""}
                  aria-pressed={selectedDay === index}
                  aria-label={`${dateBR(chartKeys[index])}: ${brl(value)} · ${percentage}% do gráfico`}
                  onPointerEnter={(event) => {
                    if (event.pointerType === "mouse") setSelectedDay(index);
                  }}
                  onPointerLeave={(event) => {
                    if (event.pointerType === "mouse") setSelectedDay(null);
                  }}
                  onClick={() => {
                    const desktopHover = window.matchMedia(
                      "(hover: hover) and (pointer: fine)",
                    ).matches;
                    if (desktopHover) return;
                    setSelectedDay((current) => (current === index ? null : index));
                  }}
                >
                  <span>
                    {brl(value)}
                    <small>{percentage}%</small>
                  </span>
                  <i
                    className={future ? "future" : ""}
                    style={{ height: Math.max(4, (value / max) * 100) + "%" }}
                  />
                  <small>{customRange ? dateBR(chartKeys[index]).slice(0, 5) : index + 1}</small>
                </button>
              );
            })}
          </div>
        </div>

        <HealthGauge d={d} rangeStart={rangeStart} rangeEnd={rangeEnd} metrics={metrics} />
      </div>

      <div className="dashboardLowerGrid">
        <OrderSummaryChart sales={periodSales} />
        <PaymentBreakdown d={d} sales={activeSales} compact />
        <CategoryChart d={d} sales={activeSales} />
        <RegionChart d={d} set={set} sales={activeSales} />
      </div>

      <div className="dashboardRankingGrid">
        <LeadRanking d={d} start={rangeStart} end={rangeEnd} />
        <PartnerRanking d={d} start={rangeStart} end={rangeEnd} />
      </div>

      <div className="panel dashboardStockSnapshot">
        <div className="dashboardStockSnapshotHead">
          <div>
            <span className="eyebrow">Estoque operacional</span>
            <h2>Relatório rápido de insumos</h2>
            <p>Itens escolhidos para acompanhamento diário.</p>
          </div>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setStockReportDraft([...(d.dashboardSupplyReportIds || [])]);
              setStockQtyDraft(
                Object.fromEntries(d.supplies.map((supply) => [supply.id, formatSupplyQty(supplyOnHand(supply))])),
              );
              setStockQtyError("");
              setStockReportEditOpen(true);
            }}
          >
            <Pencil /> Editar
          </button>
        </div>
        <div className="dashboardStockSnapshotGrid">
          {dashboardSupplies.map((supply) => {
            const health = supplyHealth(supply);
            const replenishmentProgress = supplyReplenishmentProgress(supply);
            return (
              <div
                key={supply.id}
                className={
                  "dashboardSupplyCard" +
                  (health ? ` stock-${health.status}` : "")
                }
              >
                <div className="dashboardSupplyNameRow">
                  <strong>{supply.name}</strong>
                  {health ? (
                    <span className={`stockHealthBadge ${health.status}`}>
                      {health.label}
                    </span>
                  ) : null}
                </div>
                <b>
                  {formatSupplyQty(supplyOnHand(supply))} {supplyDisplayUnit(supply)}
                </b>
                {supplyPendingQty(supply) > 0 ? (
                  <small>
                    {formatSupplyQty(Math.max(0, supply.stock))} no lote atual +{" "}
                    {formatSupplyQty(supplyPendingQty(supply))} do próximo lote
                  </small>
                ) : (
                  <small>
                    {health
                      ? `Estoque ${health.label.toLowerCase()} · ${Math.round(
                          replenishmentProgress,
                        )}% da referência de reposição`
                      : "Estoque atual"}
                  </small>
                )}
                {health ? (
                  <i
                    className="stockHealthTrack"
                    aria-label={`${Math.round(
                      replenishmentProgress,
                    )}% da referência de reposição disponível`}
                  >
                    <em style={{ width: `${replenishmentProgress}%` }} />
                  </i>
                ) : null}
              </div>
            );
          })}
          {!dashboardSupplies.length ? (
            <p className="empty">
              Nenhum insumo selecionado. Clique em Editar para escolher os itens.
            </p>
          ) : null}
        </div>
      </div>

      {stockReportEditOpen ? (
        <div className="overlay">
          <div className="systemDialog dashboardStockEditor">
            <header>
              <div>
                <small>VISÃO GERAL</small>
                <h2>Editar relatório de estoque</h2>
                <p>
                  Marque os insumos que aparecem no dashboard e, se precisar, corrija a quantidade
                  com a contagem física.
                </p>
              </div>
              <button type="button" onClick={() => setStockReportEditOpen(false)}>
                <X />
              </button>
            </header>
            <div className="dashboardStockEditorList">
              {d.supplies.map((supply) => {
                const checked = stockReportDraft.includes(supply.id);
                const draft = stockQtyDraft[supply.id] ?? "";
                const changed =
                  draft.trim() !== "" &&
                  Math.abs(parseDecimal(draft) - supplyOnHand(supply)) > 0.0001;
                return (
                  <div
                    key={supply.id}
                    className={"dashboardStockEditorItem" + (checked ? " selected" : "") + (changed ? " changed" : "")}
                  >
                    <label>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) =>
                          setStockReportDraft((current) =>
                            event.target.checked
                              ? [...current, supply.id]
                              : current.filter((id) => id !== supply.id),
                          )
                        }
                      />
                      <span>
                        <b>{supply.name}</b>
                        {changed ? (
                          <small>era {formatSupplyQty(supplyOnHand(supply))} {supply.unit}</small>
                        ) : null}
                      </span>
                    </label>
                    <div className="dashboardStockQty">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={draft}
                        onChange={(event) => {
                          const value = event.target.value;
                          setStockQtyError("");
                          setStockQtyDraft((current) => ({ ...current, [supply.id]: value }));
                        }}
                        aria-label={`Quantidade em estoque de ${supply.name}`}
                      />
                      <small>{supply.unit || "un."}</small>
                    </div>
                  </div>
                );
              })}
            </div>
            {stockQtyError ? <p className="paymentEntryError">{stockQtyError}</p> : null}
            <footer>
              <button type="button" className="secondary" onClick={() => setStockReportEditOpen(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const counts = new Map<number, number>();
                  for (const supply of d.supplies) {
                    const draft = (stockQtyDraft[supply.id] ?? "").trim();
                    if (!draft) continue;
                    const value = parseDecimal(draft);
                    if (!Number.isFinite(value) || value < 0) {
                      setStockQtyError(`Quantidade inválida em ${supply.name}.`);
                      return;
                    }
                    if (Math.abs(value - supplyOnHand(supply)) > 0.0001) counts.set(supply.id, value);
                  }
                  set((current: D) => ({
                    ...current,
                    dashboardSupplyReportIds: [...stockReportDraft],
                    supplies: current.supplies.map((supply) =>
                      counts.has(supply.id)
                        ? activateNextSupplyLot({
                            ...supply,
                            ...supplyCountAdjustment(supply, counts.get(supply.id)!),
                          })
                        : supply,
                    ),
                  }));
                  setStockReportEditOpen(false);
                }}
              >
                Salvar
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </>
  );
}

function MarketplaceSummary({ sales }: { sales: V[] }) {
  const gross = sales.reduce((sum, sale) => sum + Math.max(0, sale.paid), 0);
  const tiktok = sales
    .filter((sale) => sale.marketplace === "TikTok Shop")
    .reduce((sum, sale) => sum + Math.max(0, sale.paid), 0);
  const shopee = sales
    .filter((sale) => sale.marketplace === "Shopee")
    .reduce((sum, sale) => sum + Math.max(0, sale.paid), 0);
  return (
    <div className="panel marketplaceSummary">
      <div>
        <span>Faturamento Marketplace</span>
        <b>{brl(gross)}</b>
        <small>{sales.length} venda(s) cadastrada(s)</small>
      </div>
      <div>
        <span>TikTok Shop</span>
        <b>{brl(tiktok)}</b>
      </div>
      <div>
        <span>Shopee</span>
        <b>{brl(shopee)}</b>
      </div>
    </div>
  );
}

function categoryGradient(
  c: { category: string; value: number }[],
  total: number,
) {
  if (!total) return "#303b4c";
  let n = 0;
  const color: { [k: string]: string } = {
    Nicho: "#e0b43c",
    Árabe: "#8b5cf6",
    Designer: "#2f80ed",
  };
  return `conic-gradient(${c
    .map((x) => {
      const start = (n / total) * 360;
      n += x.value;
      return `${color[x.category]} ${start}deg ${(n / total) * 360}deg`;
    })
    .join(",")})`;
}

function Sales({
  d,
  edit,
  set,
  notify,
}: {
  d: D;
  edit?: (id: number) => void;
  set?: any;
  notify?: (s: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState(today().slice(0, 7));
  const [showFilters, setShowFilters] = useState(false);
  const [saleDay, setSaleDay] = useState("");
  const [origin, setOrigin] = useState("all");
  const [saleStatus, setSaleStatus] = useState("all");
  const monthLabel = formatMonthLabel(month);
  const selectedMonthRevenue = d.sales
    .filter(
      (sale) =>
        sale.status !== "cancelled" &&
        !isNoCost(sale) &&
        !isHistoricalSale(sale) &&
        sale.date.startsWith(month),
    )
    .reduce((sum, sale) => sum + sale.total, 0);
  function shiftMonth(delta: number) {
    const base = new Date(`${month}-01T12:00:00`);
    base.setMonth(base.getMonth() + delta);
    setMonth(`${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}`);
    setSaleDay("");
  }
  const filteredSales = d.sales.filter((sale) => {
    if (isHistoricalSale(sale)) return false;
    const client = d.clients.find((item) => item.id === sale.clientId);
    const matchesSearch = smartSearchMatch(
      query,
      saleCustomer(sale, d),
      client?.cpf,
      client?.phone,
      orderNo(sale.id),
    );
    const matchesStatus =
      saleStatus === "all" ||
      (saleStatus === "paid" &&
        sale.status !== "cancelled" &&
        sale.paid >= sale.total) ||
      (saleStatus === "open" &&
        sale.status !== "cancelled" &&
        !isMarketplaceSale(sale) &&
        sale.paid < sale.total) ||
      (saleStatus === "marketplace" &&
        sale.status !== "cancelled" &&
        isMarketplaceSale(sale)) ||
      (saleStatus === "cancelled" && sale.status === "cancelled");
    return (
      matchesSearch &&
      sale.date.startsWith(month) &&
      (!saleDay || sale.date === saleDay) &&
      (origin === "all" ||
        (origin === "marketplace" && isMarketplaceSale(sale)) ||
        (origin === "direct" && !isMarketplaceSale(sale))) &&
      matchesStatus
    );
  });
  function restoreStock(x: D, s: V) {
    return x.products.map((p) => ({
      ...p,
      stock:
        p.stock +
        s.items
          .filter((i) => i.productId === p.id)
          .reduce((n, i) => n + i.ml, 0),
      apc: Math.min(
        1,
        p.apc + (s.items.some((i) => i.productId === p.id && i.isApc) ? 1 : 0),
      ),
    }));
  }
  async function cancel(s: V) {
    if (
      !set ||
      !(await askConfirm(
        `Cancelar o pedido #${orderNo(s.id)}? O estoque será devolvido.`,
      ))
    )
      return;
    set((x: D) =>
      syncFabioPayable(
        {
          ...x,
          products: restoreStock(x, s),
          supplies: moveSupplyStock(x.supplies, s, 1),
          sales: x.sales.map((v) =>
            v.id === s.id ? { ...v, status: "cancelled" } : v,
          ),
        },
        s.id,
      ),
    );
    notify?.("Venda cancelada e estoque devolvido.");
  }
  async function remove(s: V) {
    if (
      !set ||
      !(await askConfirm(`Excluir definitivamente o pedido #${orderNo(s.id)}?`))
    )
      return;
    set((x: D) => ({
      ...x,
      products: s.status === "cancelled" ? x.products : restoreStock(x, s),
      supplies:
        s.status === "cancelled"
          ? x.supplies
          : moveSupplyStock(x.supplies, s, 1),
      sales: x.sales.filter((v) => v.id !== s.id),
      // Conta a pagar ao Fábio deste pedido: sai se ainda não foi paga.
      purchases: x.purchases.filter(
        (purchase) => purchase.fabioSaleId !== s.id || Math.max(0, Number(purchase.paid) || 0) > 0,
      ),
    }));
    notify?.("Venda excluída.");
  }
  return (
    <div className="panel table salesTablePanel">
      <div className="salesTitleRow">
        <h2>Vendas</h2>
        <span>
          Faturamento do mês: <b>{brl(selectedMonthRevenue)}</b>
        </span>
      </div>
      <div className="salesToolbar">
        <label className="salesSearch">
          <Search />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Pesquisar por cliente, CPF ou pedido"
          />
        </label>
        <div className="monthPicker" aria-label="Mês das vendas">
          <button type="button" onClick={() => shiftMonth(-1)} aria-label="Mês anterior">
            <ChevronLeft />
          </button>
          <b>{monthLabel}</b>
          <button type="button" onClick={() => shiftMonth(1)} aria-label="Próximo mês">
            <ChevronRight />
          </button>
        </div>
        <button
          type="button"
          className="filterButton"
          onClick={() => setShowFilters((visible) => !visible)}
        >
          <SlidersHorizontal /> Filtrar
        </button>
      </div>
      {showFilters ? (
        <div className="salesFilters">
          <label>
            <span>Dia</span>
            <DateInput
              value={saleDay}
              onChange={(event) => {
                setSaleDay(event.target.value);
                if (event.target.value) setMonth(event.target.value.slice(0, 7));
              }}
            />
          </label>
          <label>
            <span>Origem</span>
            <SysSelect value={origin} onChange={(event) => setOrigin(event.target.value)}>
              <option value="all">Todas</option>
              <option value="direct">Venda direta</option>
              <option value="marketplace">Marketplace</option>
            </SysSelect>
          </label>
          <label>
            <span>Status</span>
            <SysSelect value={saleStatus} onChange={(event) => setSaleStatus(event.target.value)}>
              <option value="all">Todos</option>
              <option value="paid">Pago</option>
              <option value="open">A prazo</option>
              <option value="marketplace">Marketplace</option>
              <option value="cancelled">Cancelada</option>
            </SysSelect>
          </label>
          <button type="button" onClick={() => { setSaleDay(""); setOrigin("all"); setSaleStatus("all"); }}>
            Limpar filtros
          </button>
        </div>
      ) : null}
      <div className="recordsTableScroll">
      <table>
        <thead>
          <tr>
            <th>Pedido</th>
            <th>Cliente</th>
            <th>Produtos</th>
            <th>Pagamento</th>
            <th>Origem</th>
            <th>Total</th>
            <th>Status</th>
            {edit ? <th>Ações</th> : null}
          </tr>
        </thead>
        <tbody>
          {filteredSales.map((s) => (
            <tr
              key={s.id}
              className={s.status === "cancelled" ? "cancelled" : ""}
            >
              <td>
                #{orderNo(s.id)}
                <small>{dateBR(s.date)}</small>
                {s.status === "cancelled" ? <em>Cancelada</em> : null}
              </td>
              <td>{saleCustomer(s, d)}</td>
              <td>
                {sealedLines(s.sealedResale).map((line, index) => (
                  <small key={"sealed" + index} className="sealedResaleTag">
                    Lacrado: {line.perfume}
                    {line.qty > 1 ? ` (x${line.qty})` : ""}
                  </small>
                ))}
                {s.items.map((x, i) => (
                  <small key={i}>
                    {saleItemName(x, d, false)} —{" "}
                    {x.ml} ml{x.isApc ? " · APC" : ""}
                  </small>
                ))}
              </td>
              <td>
                {s.payment}
                {s.dueDate ? (
                  <small>
                    {dateBR(s.dueDate)} · {brl(s.installment || 0)}
                  </small>
                ) : null}
              </td>
              <td>
                {isMarketplaceSale(s) ? s.marketplace || "Marketplace" : s.sealedResale ? "Perfume lacrado" : "Venda direta"}
                {s.marketplaceFee ? (
                  <small>Taxa: {brl(s.marketplaceFee)}</small>
                ) : null}
                {set ? (
                  <TrackingEditor
                    sale={s}
                    onSave={(code) => {
                      saveSaleTracking(set, s.id, code);
                      notify?.(
                        code
                          ? `Rastreio do pedido #${orderNo(s.id)} salvo: ${code}.`
                          : `Rastreio do pedido #${orderNo(s.id)} removido.`,
                      );
                    }}
                  />
                ) : s.mandaBem?.tracking && trackingAllowed(s) ? (
                  <small>Rastreio: {s.mandaBem.tracking}</small>
                ) : null}
              </td>
              <td>
                {brl(s.total)}
                <small>Insumos: {brl(packaging(s, d.supplies).total)}</small>
                {saleExpenseBreakdown(s, d).freight > 0 ? (
                  <small className="saleFreightCost">
                    Frete DAF: {brl(saleExpenseBreakdown(s, d).freight)}
                  </small>
                ) : null}
              </td>
              <td>{saleBadge(s)}</td>
              {edit ? (
                <td>
                  <div className="tableActions rowActions">
                    {s.status !== "cancelled" ? (
                      <button
                        type="button"
                        className="iconButton"
                        onClick={() => edit(s.id)}
                      >
                        <Pencil />
                        Editar
                      </button>
                    ) : null}
                    <RowMenu
                      label={`Mais ações do pedido #${orderNo(s.id)}`}
                      items={[
                        {
                          label: "Cancelar venda",
                          icon: <Ban />,
                          danger: true,
                          hidden: s.status === "cancelled",
                          onSelect: () => cancel(s),
                        },
                        {
                          label: "Excluir",
                          icon: <Trash2 />,
                          danger: true,
                          onSelect: () => remove(s),
                        },
                      ]}
                    />
                  </div>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {!filteredSales.length ? <p className="empty">Nenhuma venda encontrada.</p> : null}
      </div>
    </div>
  );
}
const standardPayments = ["Pix", "Cartão de Crédito", "Dinheiro", "À prazo"];
function isNoCost(s: V) {
  return s.payment === "Outro" || !standardPayments.includes(s.payment);
}
function saleBadge(s: V) {
  const label =
    s.status === "cancelled"
      ? "Cancelada"
      : isMarketplaceSale(s)
        ? "Marketplace"
      : isNoCost(s)
        ? "Sem custo"
        : isSaleSettled(s)
          ? "Pago"
          : "A prazo";
  return (
    <span
      className={`saleBadge ${label
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f ]/g, "")}`}
    >
      {label}
    </span>
  );
}

function saleOriginBadge(s: V) {
  const label = isMarketplaceSale(s) ? s.marketplace || "Marketplace" : "Venda direta";
  const css = isMarketplaceSale(s)
    ? s.marketplace === "TikTok Shop"
      ? "tiktok"
      : "shopee"
    : "direct";
  return <strong className={`prepareOrigin ${css}`}>{label}</strong>;
}

function saleShippingLabel(s: V) {
  if (isMarketplaceSale(s)) return "";
  return String(s.shippingMethod || "").trim();
}

// ─── Código de rastreio manual ───────────────────────────────────────────────

/** Grava o código de rastreio de uma venda (sale.mandaBem.tracking, lido pelo CRM). */
function saveSaleTracking(set: any, saleId: number, code: string | null) {
  set((x: D) => ({
    ...x,
    sales: x.sales.map((sale) => (sale.id === saleId ? withTrackingCode(sale, code) : sale)),
  }));
}

function TrackingEditor({
  sale,
  onSave,
  label,
}: {
  sale: V;
  onSave: (code: string | null) => void;
  label?: string;
}) {
  const current = sale.mandaBem?.tracking || "";
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(current);
  const [error, setError] = useState("");
  if (!trackingAllowed(sale) || sale.status === "cancelled") return null;
  function start() {
    setValue(current);
    setError("");
    setEditing(true);
  }
  function save() {
    const parsed = normalizeTrackingCode(value);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if ((parsed.code || "") !== current) onSave(parsed.code);
    setEditing(false);
  }
  if (!editing) {
    return current ? (
      <span className="trackingChip">
        <Truck />
        <span>
          {label ? <small>{label}</small> : null}
          <b title="Código de rastreio">{current}</b>
        </span>
        <button type="button" onClick={start} aria-label={`Corrigir o código de rastreio ${current}`}>
          <Pencil />
        </button>
      </span>
    ) : (
      <button type="button" className="trackingAddButton" onClick={start}>
        <Plus /> Código de rastreio{label ? ` ${label}` : ""}
      </button>
    );
  }
  return (
    <span className="trackingEditor">
      <label>
        <span>Código de rastreio{label ? ` ${label}` : ""}</span>
        <input
          value={value}
          autoFocus
          maxLength={60}
          placeholder="Ex.: QX123456789BR"
          aria-invalid={Boolean(error)}
          onChange={(event) => {
            setValue(event.target.value);
            setError("");
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              save();
            }
            if (event.key === "Escape") setEditing(false);
          }}
        />
      </label>
      <span className="trackingEditorActions">
        <button type="button" className="trackingSave" onClick={save}>
          Salvar
        </button>
        <button type="button" className="trackingCancel" onClick={() => setEditing(false)}>
          Cancelar
        </button>
      </span>
      {error ? (
        <small className="trackingError" role="alert">
          {error}
        </small>
      ) : (
        <small className="trackingHint">Deixe vazio para tirar o rastreio.</small>
      )}
    </span>
  );
}

function Prepare({
  d,
  set,
  notify,
}: {
  d: D;
  set: any;
  notify: (s: string) => void;
}) {
  type PreparationStatus = "preparing" | "accumulating" | "waiting";
  type PreparationGroup = {
    key: string;
    sales: V[];
    customer: string;
    status: PreparationStatus;
  };

  const [tab, setTab] = useState("pending");
  const [simplifiedOpen, setSimplifiedOpen] = useState(false);

  const operationalSales = d.sales.filter(
    (sale) => sale.status !== "cancelled" && !isHistoricalSale(sale),
  );
  const pendingSales = operationalSales.filter((sale) => !sale.prepared);
  const groupedPendingMap = new Map<string, PreparationGroup>();

  pendingSales.forEach((sale) => {
    const customer = saleCustomer(sale, d);
    const customerKey = sale.clientId
      ? `client:${sale.clientId}`
      : `name:${customer.trim().toLowerCase()}`;
    const originKey = isMarketplaceSale(sale)
      ? `marketplace:${sale.marketplace || "marketplace"}`
      : "direct";
    const key = `${customerKey}|${originKey}`;
    const existing = groupedPendingMap.get(key);
    if (existing) {
      existing.sales.push(sale);
      const statuses = existing.sales.map(getPreparationStatus);
      existing.status = statuses.includes("accumulating")
        ? "accumulating"
        : statuses.includes("waiting")
          ? "waiting"
          : "preparing";
      return;
    }
    groupedPendingMap.set(key, {
      key,
      sales: [sale],
      customer,
      status: getPreparationStatus(sale),
    });
  });

  const pendingGroups = Array.from(groupedPendingMap.values()).map((group) => ({
    ...group,
    sales: [...group.sales].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id - b.id,
    ),
  }));
  const doneGroups: PreparationGroup[] = operationalSales
    .filter((sale) => sale.prepared)
    .map((sale) => ({
      key: `done:${sale.id}`,
      sales: [sale],
      customer: saleCustomer(sale, d),
      status: getPreparationStatus(sale),
    }));

  const list =
    tab === "done"
      ? doneGroups
      : pendingGroups.filter((group) =>
          tab === "waiting"
            ? group.status === "accumulating" || group.status === "waiting"
            : group.status === "preparing",
        );
  const waitingCount = pendingGroups.filter(
    (group) => group.status === "accumulating" || group.status === "waiting",
  ).length;
  const preparingCount = pendingGroups.filter(
    (group) => group.status === "preparing",
  ).length;

  async function reopenGroup(group: PreparationGroup) {
    const orders = group.sales.map((sale) => "#" + orderNo(sale.id)).join(", ");
    const confirmed = await askConfirm(
      `Tem certeza que deseja reverter ${group.sales.length > 1 ? "os pedidos" : "o pedido"} ${orders} de ${group.customer}? ${group.sales.length > 1 ? "Eles voltam" : "Ele volta"} para A preparar e sai${group.sales.length > 1 ? "m" : ""} da lista de envios.`,
      {
        title: "Reverter pedido finalizado",
        confirmLabel: "Sim, reverter",
        cancelLabel: "Manter finalizado",
        danger: true,
      },
    );
    if (confirmed) toggleGroup(group);
  }

  function toggleItemDone(saleId: number, itemIndex: number) {
    set((state: D) => ({
      ...state,
      sales: state.sales.map((sale) => {
        if (sale.id !== saleId) return sale;
        const current = new Set(sale.preparedItems || []);
        if (current.has(itemIndex)) current.delete(itemIndex);
        else current.add(itemIndex);
        return {
          ...sale,
          preparedItems: Array.from(current).sort((a, b) => a - b),
        };
      }),
    }));
  }

  function toggleGroup(group: PreparationGroup) {
    const saleIds = new Set(group.sales.map((sale) => sale.id));
    const done = !group.sales.every((sale) => sale.prepared);
    set((state: D) => ({
      ...state,
      sales: state.sales.map((sale) =>
        saleIds.has(sale.id)
          ? {
              ...sale,
              prepared: done,
              sent: done ? sale.sent : false,
            }
          : sale,
      ),
    }));
    notify(
      done
        ? `${group.sales.length > 1 ? "Pedidos" : "Pedido"} de ${group.customer} movido(s) para Finalizados.`
        : `${group.sales.length > 1 ? "Pedidos" : "Pedido"} de ${group.customer} voltou(aram) para A preparar.`,
    );
  }

  function prepareGroup(group: PreparationGroup) {
    const saleIds = new Set(group.sales.map((sale) => sale.id));
    set((state: D) => ({
      ...state,
      sales: state.sales.map((sale) =>
        saleIds.has(sale.id)
          ? {
              ...sale,
              prepared: true,
              sent: false,
              shippingMethod: isMarketplaceSale(sale)
                ? sale.marketplace || "TikTok Shop"
                : sale.shippingMethod,
            }
          : sale,
      ),
    }));
    notify(
      `${group.sales.length > 1 ? "Pedidos" : "Pedido"} de ${group.customer} finalizado(s). A forma de entrega definida na venda foi mantida.`,
    );
  }

  function setPreparationStatus(
    group: PreparationGroup,
    preparationStatus: PreparationStatus,
  ) {
    const saleIds = new Set(group.sales.map((sale) => sale.id));
    set((state: D) => ({
      ...state,
      sales: state.sales.map((sale) =>
        saleIds.has(sale.id)
          ? {
              ...sale,
              preparationStatus,
              accumulatingDecants: preparationStatus === "accumulating",
            }
          : sale,
      ),
    }));
    notify(
      preparationStatus === "preparing"
        ? `Pedidos de ${group.customer} voltaram para A preparar.`
        : `Pedidos de ${group.customer} marcados como Vai acumular/esperar.`,
    );
  }
  const simplifiedMap = new Map<
    number,
    { product: P; volumes: Map<number, number>; totalDecants: number }
  >();
  d.sales
    .filter(
      (sale) =>
        sale.status !== "cancelled" &&
        !isHistoricalSale(sale) &&
        !sale.prepared &&
        getPreparationStatus(sale) === "preparing",
    )
    .forEach((sale) => {
      sale.items
        .filter((item) => !item.isApc)
        .forEach((item) => {
          const product = d.products.find(
            (candidate) => candidate.id === item.productId,
          );
          if (!product) return;
          const current = simplifiedMap.get(product.id) || {
            product,
            volumes: new Map<number, number>(),
            totalDecants: 0,
          };
          current.volumes.set(
            item.ml,
            (current.volumes.get(item.ml) || 0) + 1,
          );
          current.totalDecants += 1;
          simplifiedMap.set(product.id, current);
        });
    });
  const simplifiedDecants = Array.from(simplifiedMap.values()).sort((a, b) =>
    `${a.product.brand} ${a.product.name}`.localeCompare(
      `${b.product.brand} ${b.product.name}`,
      "pt-BR",
      { sensitivity: "base" },
    ),
  );
  const simplifiedTotalDecants = simplifiedDecants.reduce(
    (sum, item) => sum + item.totalDecants,
    0,
  );

  return (
    <>
    <div className="panel">
      <div className="preparePanelHead">
        <div>
          <h2>Pedidos para preparar</h2>
          <p>Lista alimentada exclusivamente pelas vendas.</p>
        </div>
        <button
          type="button"
          className="simplifiedPrepareButton"
          onClick={() => setSimplifiedOpen(true)}
        >
          Simplificado
        </button>
      </div>
      <div className="segmented">
        <button
          className={tab === "pending" ? "active" : ""}
          onClick={() => setTab("pending")}
        >
          A preparar{preparingCount ? ` (${preparingCount})` : ""}
        </button>
        <button
          className={tab === "waiting" ? "active" : ""}
          onClick={() => setTab("waiting")}
        >
          Em espera{waitingCount ? ` (${waitingCount})` : ""}
        </button>
        <button
          className={tab === "done" ? "active" : ""}
          onClick={() => setTab("done")}
        >
          Finalizados
        </button>
      </div>
      <div className="prepare">
        {list.map((group) => {
          const representative = group.sales[0];
          const items = group.sales.flatMap((sale) =>
            sale.items.map((item) => ({ sale, item })),
          );
          const done = group.sales.every((sale) => sale.prepared);
          // Cada decante pode ser marcado ao ser feito, mesmo num pedido de um decante só.
          const itemChecklist = !done && items.length > 0;
          const itemsDone = items.filter(({ sale, item }) =>
            (sale.preparedItems || []).includes(sale.items.indexOf(item)),
          ).length;
          const shippingMethods = Array.from(
            new Set(group.sales.map(saleShippingLabel).filter(Boolean)),
          );
          return (
            <div key={group.key} className={done ? "done" : ""}>
              <button
                className="checkButton"
                aria-label={done ? "Reabrir pedido" : "Finalizar pedido"}
                onClick={() =>
                  done ? void reopenGroup(group) : prepareGroup(group)
                }
              >
                {done ? <Check /> : null}
              </button>
              <span>
                <b>{group.customer}</b>
                {group.sales.length > 1 ? (
                  <small className="prepareGroupedOrders">
                    {group.sales.length} pedidos reunidos ·{" "}
                    {group.sales
                      .map((sale) => "#" + orderNo(sale.id))
                      .join(" · ")}
                  </small>
                ) : null}
                {itemChecklist ? (
                  <small className="prepareItemProgress">
                    {itemsDone} de {items.length}{" "}
                    {items.length === 1 ? "decante feito" : "decantes feitos"}
                  </small>
                ) : null}
                {items.map(({ sale, item }, index) => {
                  const label = `${saleItemName(item, d, false)} — ${item.ml} ml${item.isApc ? " · APC" : ""}`;
                  if (!itemChecklist)
                    return <small key={`${sale.id}-${index}`}>{label}</small>;
                  const itemIndex = sale.items.indexOf(item);
                  const itemDone = (sale.preparedItems || []).includes(itemIndex);
                  return (
                    <label
                      key={`${sale.id}-${index}`}
                      className={"prepareItemCheck" + (itemDone ? " itemDone" : "")}
                    >
                      <input
                        type="checkbox"
                        checked={itemDone}
                        onChange={() => toggleItemDone(sale.id, itemIndex)}
                      />
                      <span>{label}</span>
                    </label>
                  );
                })}
                <span className="prepareTracking">
                  {group.sales.map((sale) => (
                    <TrackingEditor
                      key={sale.id}
                      sale={sale}
                      label={group.sales.length > 1 ? `· #${orderNo(sale.id)}` : undefined}
                      onSave={(code) => {
                        saveSaleTracking(set, sale.id, code);
                        notify(
                          code
                            ? `Rastreio do pedido #${orderNo(sale.id)} salvo: ${code}.`
                            : `Rastreio do pedido #${orderNo(sale.id)} removido.`,
                        );
                      }}
                    />
                  ))}
                </span>
              </span>
              <div className="prepareBadges">
                {shippingMethods.length ? (
                  <span className="prepareShippingMethod">
                    <Truck />
                    {shippingMethods.join(" · ")}
                  </span>
                ) : null}
                {saleOriginBadge(representative)}
              </div>
              <span className="prepareActions">
                {done ? (
                  <em>Finalizado</em>
                ) : (
                  <label className="preparationStatus">
                    <SysSelect
                      aria-label={`Situação dos pedidos de ${group.customer}`}
                      // "Vai acumular" e "Vai esperar" viraram uma opção só.
                      value={group.status === "preparing" ? "preparing" : "waiting"}
                      onChange={(event) =>
                        setPreparationStatus(
                          group,
                          event.target.value as PreparationStatus,
                        )
                      }
                    >
                      <option value="preparing">A preparar</option>
                      <option value="waiting">Vai acumular/esperar</option>
                    </SysSelect>
                  </label>
                )}
              </span>
            </div>
          );
        })}
        {!list.length ? <p>Nenhum pedido nesta lista.</p> : null}
      </div>
    </div>
    {simplifiedOpen ? (
      <div className="overlay">
        <div className="systemDialog simplifiedPrepareDialog">
          <header>
            <div>
              <small>PREPARAÇÃO DE DECANTES</small>
              <h2>Visualização simplificada</h2>
            </div>
            <button
              type="button"
              onClick={() => setSimplifiedOpen(false)}
              aria-label="Fechar visualização simplificada"
            >
              <X />
            </button>
          </header>
          <div className="simplifiedPrepareIntro">
            <p>
              Somente pedidos em <b>A preparar</b>. APCs ficam fora desta
              contagem.
            </p>
            <div className="simplifiedPrepareSummary">
              <div>
                <span>Perfumes</span>
                <b>{simplifiedDecants.length}</b>
              </div>
              <div>
                <span>Decantes</span>
                <b>{simplifiedTotalDecants}</b>
              </div>
            </div>
          </div>
          <div className="simplifiedPrepareList">
            {simplifiedDecants.map(({ product, volumes, totalDecants }) => (
              <article className="simplifiedPrepareCard" key={product.id}>
                <div className="simplifiedPrepareCardHead">
                  <div>
                    <small>{product.brand}</small>
                    <b>{product.name}</b>
                  </div>
                  <span className="simplifiedPrepareTotal">
                    {totalDecants} {totalDecants === 1 ? "decante" : "decantes"}
                  </span>
                </div>
                <div className="simplifiedVolumes">
                  {Array.from(volumes.entries())
                    .sort(([a], [b]) => a - b)
                    .map(([ml, quantity]) => (
                      <span key={ml}>
                        <b>{ml} ml</b>
                        <small>
                          {quantity} {quantity === 1 ? "unidade" : "unidades"}
                        </small>
                      </span>
                    ))}
                </div>
              </article>
            ))}
            {!simplifiedDecants.length ? (
              <p className="empty">Nenhum decante marcado como A preparar.</p>
            ) : null}
          </div>
        </div>
      </div>
    ) : null}
    </>
  );
}

function mandaBemSuggestedWeight(sale: V) {
  const apcCount = sale.items.filter((item) => item.isApc).length;
  const decantCount = sale.items.filter((item) => !item.isApc).length;
  if (apcCount >= 2) return 2;
  if (apcCount === 1) return 1;
  return decantCount <= 3 ? 0.3 : 1;
}

function mandaBemServiceFromSale(sale: V) {
  const method = String(sale.shippingMethod || "").toLowerCase();
  if (method.includes("sedex")) return "SEDEX";
  if (method.includes("mini")) return "PACMINI";
  if (method.includes("pac")) return "PAC";
  if (method.includes("loggi")) return "LOGGI";
  if (method.includes("correios")) return "PAC";
  return "PAC";
}

function mandaBemEligibleSale(sale: V) {
  if (isMarketplaceSale(sale)) return false;
  const method = String(sale.shippingMethod || "").toLowerCase();
  return method.includes("correios") || method.includes("loggi");
}

async function mandaBemRequest(action: string, payload: Record<string, any> = {}) {
  if (action !== "status") throw new Error("Execução comercial MandaBem desativada. Nenhuma operação externa foi enviada.");
  const response = await fetch(`/api/mandabem?action=${encodeURIComponent(action)}`, {
    method: action === "status" ? "GET" : "POST",
    headers:
      action === "status" ? undefined : { "Content-Type": "application/json" },
    body: action === "status" ? undefined : JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      data?.error ||
        data?.details?.resultado?.erro ||
        "Não foi possível comunicar com a MandaBem.",
    );
  }
  return data?.data ?? data;
}

function mandaBemResult(data: any) {
  return data?.resultado || data || {};
}

function mandaBemShipmentRows(data: any) {
  const result = mandaBemResult(data);
  const rows = result?.dados;
  if (!rows) return [];
  return Array.isArray(rows) ? rows : [rows];
}

function Shipping({
  d,
  set,
  notify,
}: {
  d: D;
  set: any;
  notify: (s: string) => void;
}) {
  const [tab, setTab] = useState("pending");
  const [addressIndex, setAddressIndex] = useState<Record<number, number>>({});
  const [shippingQuery, setShippingQuery] = useState("");
  const [shippingMonth, setShippingMonth] = useState(today().slice(0, 7));
  const [labelSale, setLabelSale] = useState<V | null>(null);
  const [labelBusy, setLabelBusy] = useState(false);
  const [labelError, setLabelError] = useState("");
  const [labelDraft, setLabelDraft] = useState({
    destinatario: "",
    forma_envio: "PAC",
    cep: "",
    logradouro: "",
    numero: "",
    complemento: "",
    bairro: "",
    cidade: "",
    estado: "",
    peso: "0.3",
    email: "",
    cpf_destinatario: "",
    valor_seguro: "",
    altura: "",
    comprimento: "",
    largura: "",
    observacao: "",
  });

  const shippingMonthLabel = formatMonthLabel(shippingMonth);

  function shiftShippingMonth(delta: number) {
    const base = new Date(`${shippingMonth}-01T12:00:00`);
    base.setMonth(base.getMonth() + delta);
    setShippingMonth(
      `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}`,
    );
  }

  const list = d.sales.filter(
    (sale) =>
      sale.status !== "cancelled" &&
      sale.prepared &&
      !isHistoricalSale(sale) &&
      sale.date.startsWith(shippingMonth) &&
      (tab === "sent" ? sale.sent : !sale.sent) &&
      smartSearchMatch(
        shippingQuery,
        saleCustomer(sale, d),
        d.clients.find((client) => client.id === sale.clientId)?.cpf,
        d.clients.find((client) => client.id === sale.clientId)?.phone,
        orderNo(sale.id),
      ),
  );

  function toggle(sale: V) {
    const sent = !sale.sent;
    set((state: D) => ({
      ...state,
      sales: state.sales.map((item) =>
        item.id === sale.id ? { ...item, sent } : item,
      ),
    }));
    notify(
      sent
        ? `Pedido #${orderNo(sale.id)} movido para Enviados.`
        : `Pedido #${orderNo(sale.id)} voltou para A enviar.`,
    );
  }

  function changeShippingMethod(
    saleId: number,
    shippingMethod: V["shippingMethod"],
  ) {
    set((state: D) => ({
      ...state,
      sales: state.sales.map((sale) =>
        sale.id === saleId ? { ...sale, shippingMethod } : sale,
      ),
    }));
    notify("Forma de envio atualizada.");
  }

  function updateShippingClientField(
    clientId: number,
    field:
      | "name"
      | "phone"
      | "cpf"
      | "cep"
      | "number"
      | "complement"
      | "district"
      | "city"
      | "state",
    value: string,
  ) {
    const nextValue =
      field === "phone"
        ? formatClientPhone(value)
        : field === "cpf"
          ? formatCpf(value)
          : value;
    set((state: D) => ({
      ...state,
      clients: state.clients.map((client) =>
        client.id === clientId ? { ...client, [field]: nextValue } : client,
      ),
    }));
  }

  function updateShippingCustomerName(sale: V, value: string) {
    if (sale.clientId && d.clients.some((client) => client.id === sale.clientId)) {
      updateShippingClientField(sale.clientId, "name", value);
      return;
    }
    set((state: D) => ({
      ...state,
      sales: state.sales.map((item) =>
        item.id === sale.id ? { ...item, customerName: value } : item,
      ),
    }));
  }

  function updateShippingAddress(
    clientId: number,
    index: number,
    field: "value" | "label" | "district" | "city" | "state" | "complement",
    value: string,
  ) {
    set((state: D) => ({
      ...state,
      clients: state.clients.map((client) => {
        if (client.id !== clientId) return client;
        const addresses = [...client.addresses];
        if (!addresses[index]) {
          addresses[index] = { label: "Principal", value: "" };
        }
        addresses[index] = { ...addresses[index], [field]: value };
        return { ...client, addresses };
      }),
    }));
  }

  function openMandaBemLabel(sale: V) {
    const client = d.clients.find((item) => item.id === sale.clientId);
    const selectedIndex = addressIndex[sale.id] || 0;
    const address = client?.addresses[selectedIndex] || client?.addresses[0];
    setLabelSale(sale);
    setLabelError("");
    setLabelDraft({
      destinatario: saleCustomer(sale, d).slice(0, 40),
      forma_envio: mandaBemServiceFromSale(sale),
      cep: client?.cep || "",
      logradouro: address?.value || "",
      numero: client?.number || "",
      complemento: address?.complement || client?.complement || "",
      bairro: address?.district || client?.district || "",
      cidade: address?.city || client?.city || "",
      estado: address?.state || client?.state || "",
      peso: String(mandaBemSuggestedWeight(sale)),
      email: "",
      cpf_destinatario: client?.cpf || "",
      valor_seguro: "",
      altura: "",
      comprimento: "",
      largura: "",
      observacao: `Pedido #${orderNo(sale.id)}`.slice(0, 30),
    });
  }

  async function generateMandaBemShipment() {
    if (!labelSale) return;
    const required = [
      labelDraft.destinatario,
      labelDraft.forma_envio,
      labelDraft.cep,
      labelDraft.logradouro,
      labelDraft.numero,
      labelDraft.bairro,
      labelDraft.cidade,
      labelDraft.estado,
      labelDraft.peso,
    ];
    if (required.some((value) => !String(value || "").trim())) {
      setLabelError("Preencha os campos obrigatórios antes de gerar o envio.");
      return;
    }

    setLabelBusy(true);
    setLabelError("");
    try {
      const averagePrice = Math.max(
        0.01,
        Number(labelSale.total || 0) / Math.max(1, labelSale.items.length),
      );
      const response = await mandaBemRequest("generate", {
        ...labelDraft,
        ref_id: orderNo(labelSale.id),
        integration: "DAF Splits",
        produtos: labelSale.items.map((item) => {
          return {
            nome: `${saleItemName(item, d)} · ${item.ml} ml${item.isApc ? " · APC" : ""}`,
            quantidade: 1,
            preco: Number(averagePrice.toFixed(2)),
          };
        }),
      });
      const result = mandaBemResult(response);
      if (String(result?.sucesso || "").toLowerCase() === "false") {
        throw new Error(result?.erro || "A MandaBem recusou a geração do envio.");
      }
      const envioId = String(result?.envio_id || result?.id || "");
      set((state: D) => ({
        ...state,
        sales: state.sales.map((sale) =>
          sale.id === labelSale.id
            ? {
                ...sale,
                mandaBem: {
                  envioId,
                  service: labelDraft.forma_envio,
                  status: result?.mensagem || "Envio gerado",
                  createdAt: today(),
                },
              }
            : sale,
        ),
      }));
      notify(
        envioId
          ? `Envio MandaBem #${envioId} gerado para o pedido #${orderNo(labelSale.id)}.`
          : `Envio MandaBem gerado para o pedido #${orderNo(labelSale.id)}.`,
      );
      setLabelSale(null);
    } catch (error: any) {
      setLabelError(error?.message || "Não foi possível gerar o envio.");
    } finally {
      setLabelBusy(false);
    }
  }

  return (
    <>
    <div className="panel shippingControlPanel">
      <div className="shippingPageHead">
        <div>
          <h2>Controle de envios</h2>
          <p>Apenas pedidos já preparados aparecem aqui.</p>
        </div>
      </div>

      <div className="shippingTabsRow">
        <div className="segmented">
          <button
            className={tab === "pending" ? "active" : ""}
            onClick={() => setTab("pending")}
          >
            A enviar
          </button>
          <button
            className={tab === "sent" ? "active" : ""}
            onClick={() => setTab("sent")}
          >
            Enviados
          </button>
        </div>
      </div>

      <div className="shippingToolbar">
        <label className="shippingSearch">
          <Search />
          <input
            value={shippingQuery}
            onChange={(event) => setShippingQuery(event.target.value)}
            placeholder="Pesquisar pelo nome do cliente"
            aria-label="Pesquisar cliente nos envios"
          />
        </label>
        <div className="monthPicker shippingMonthPicker" aria-label="Mês dos envios">
          <button
            type="button"
            onClick={() => shiftShippingMonth(-1)}
            aria-label="Mês anterior"
          >
            <ChevronLeft />
          </button>
          <b>{shippingMonthLabel}</b>
          <button
            type="button"
            onClick={() => shiftShippingMonth(1)}
            aria-label="Próximo mês"
          >
            <ChevronRight />
          </button>
        </div>
      </div>

      <div className="shipping">
        {list.map((sale) => {
          const client = d.clients.find((item) => item.id === sale.clientId);
          const selectedAddressIndex = addressIndex[sale.id] || 0;
          const selectedAddress =
            client?.addresses[selectedAddressIndex] || client?.addresses[0];
          return (
            <div
              className={`shippingItem ${sale.sent ? "done" : ""}`}
              key={sale.id}
            >
              <button
                className="checkButton"
                aria-label={
                  sale.sent ? "Marcar como não enviado" : "Marcar como enviado"
                }
                onClick={() => toggle(sale)}
              >
                {sale.sent ? <Check /> : null}
              </button>
              <details>
                <summary>
                  <span className="shippingCustomer">
                    <b>
                      Pedido #{orderNo(sale.id)} · {saleCustomer(sale, d)}
                    </b>
                    <small>
                      {sale.items
                        .map(
                          (item) =>
                            `${saleItemName(item, d, false)} — ${item.ml} ml`,
                        )
                        .join(" · ")}
                    </small>
                  </span>
                  <strong
                    className={`shippingMethod ${shippingClass(
                      isMarketplaceSale(sale)
                        ? sale.marketplace
                        : sale.shippingMethod,
                    )}`}
                  >
                    {isMarketplaceSale(sale)
                      ? sale.marketplace || "Marketplace"
                      : sale.shippingMethod || "Envio não informado"}
                  </strong>
                  <strong className="deliveryTitle">
                    Informações de entrega
                  </strong>
                </summary>

                {tab === "sent" ? (
                  <div className="sentDeliverySummary">
                    <div className="sentDeliveryCard customer">
                      <span>Cliente</span>
                      <b>{saleCustomer(sale, d)}</b>
                      <small>
                        {[client?.phone, client?.cpf].filter(Boolean).join(" · ") ||
                          "Telefone e CPF não informados"}
                      </small>
                    </div>
                    <div className="sentDeliveryCard address">
                      <span>Endereço de entrega</span>
                      <b>
                        {selectedAddress?.value || "Endereço não informado"}
                        {client?.number ? `, ${client.number}` : ""}
                        {client?.complement ? ` · ${client.complement}` : ""}
                      </b>
                      <small>
                        {[
                          selectedAddress?.district || client?.district,
                          [
                            selectedAddress?.city || client?.city,
                            selectedAddress?.state || client?.state,
                          ]
                            .filter(Boolean)
                            .join(" / "),
                          client?.cep ? `CEP ${client.cep}` : "",
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Dados complementares não informados"}
                      </small>
                    </div>
                    <div className="sentDeliveryCard shippingMethodCard">
                      <span>Forma de envio</span>
                      <b>
                        {isMarketplaceSale(sale)
                          ? sale.marketplace || "Marketplace"
                          : sale.shippingMethod || "Envio não informado"}
                      </b>
                      <small>Pedido já despachado</small>
                    </div>
                  </div>
                ) : (
                  <div className="sentDeliverySummary pendingDeliverySummary">
                    <div className="sentDeliveryCard editableDeliveryCard customer">
                      <span>Cliente</span>
                      <label>
                        <small>Nome</small>
                        <input
                          value={saleCustomer(sale, d)}
                          onChange={(event) =>
                            updateShippingCustomerName(sale, event.target.value)
                          }
                        />
                      </label>
                      <div className="editableDeliveryFields two">
                        <label>
                          <small>CPF</small>
                          <input
                            value={client?.cpf || ""}
                            onChange={(event) =>
                              client
                                ? updateShippingClientField(
                                    client.id,
                                    "cpf",
                                    event.target.value,
                                  )
                                : undefined
                            }
                            placeholder="Não informado"
                            disabled={!client}
                          />
                        </label>
                        <label>
                          <small>Telefone</small>
                          <input
                            value={client?.phone || ""}
                            onChange={(event) =>
                              client
                                ? updateShippingClientField(
                                    client.id,
                                    "phone",
                                    event.target.value,
                                  )
                                : undefined
                            }
                            placeholder="Não informado"
                            disabled={!client}
                          />
                        </label>
                      </div>
                    </div>

                    <div className="sentDeliveryCard editableDeliveryCard address">
                      <span>Endereço de entrega</span>
                      {client?.addresses.length ? (
                        <label>
                          <small>Endereço cadastrado</small>
                          <SysSelect
                            value={selectedAddressIndex}
                            onChange={(event) =>
                              setAddressIndex((current) => ({
                                ...current,
                                [sale.id]: Number(event.target.value),
                              }))
                            }
                          >
                            {client.addresses.map((address, index) => (
                              <option key={index} value={index}>
                                {address.label ? `${address.label} — ` : ""}
                                {address.value}
                              </option>
                            ))}
                          </SysSelect>
                        </label>
                      ) : null}

                      <label>
                        <small>Logradouro</small>
                        <input
                          value={selectedAddress?.value || ""}
                          onChange={(event) =>
                            client
                              ? updateShippingAddress(
                                  client.id,
                                  selectedAddressIndex,
                                  "value",
                                  event.target.value,
                                )
                              : undefined
                          }
                          placeholder="Endereço não informado"
                          disabled={!client}
                        />
                      </label>

                      <div className="editableDeliveryFields three">
                        <label>
                          <small>Número</small>
                          <input
                            value={client?.number || ""}
                            onChange={(event) =>
                              client
                                ? updateShippingClientField(
                                    client.id,
                                    "number",
                                    event.target.value,
                                  )
                                : undefined
                            }
                            placeholder="Não informado"
                            disabled={!client}
                          />
                        </label>
                        <label>
                          <small>Complemento</small>
                          <input
                            value={
                              selectedAddress?.complement ||
                              client?.complement ||
                              ""
                            }
                            onChange={(event) => {
                              if (!client) return;
                              updateShippingAddress(
                                client.id,
                                selectedAddressIndex,
                                "complement",
                                event.target.value,
                              );
                              updateShippingClientField(
                                client.id,
                                "complement",
                                event.target.value,
                              );
                            }}
                            placeholder="Não informado"
                            disabled={!client}
                          />
                        </label>
                        <label>
                          <small>CEP</small>
                          <input
                            value={client?.cep || ""}
                            onChange={(event) =>
                              client
                                ? updateShippingClientField(
                                    client.id,
                                    "cep",
                                    event.target.value,
                                  )
                                : undefined
                            }
                            placeholder="Não informado"
                            disabled={!client}
                          />
                        </label>
                      </div>

                      <div className="editableDeliveryFields three">
                        <label>
                          <small>Bairro</small>
                          <input
                            value={
                              selectedAddress?.district ||
                              client?.district ||
                              ""
                            }
                            onChange={(event) => {
                              if (!client) return;
                              updateShippingAddress(
                                client.id,
                                selectedAddressIndex,
                                "district",
                                event.target.value,
                              );
                              updateShippingClientField(
                                client.id,
                                "district",
                                event.target.value,
                              );
                            }}
                            placeholder="Não informado"
                            disabled={!client}
                          />
                        </label>
                        <label>
                          <small>Cidade</small>
                          <input
                            value={
                              selectedAddress?.city || client?.city || ""
                            }
                            onChange={(event) => {
                              if (!client) return;
                              updateShippingAddress(
                                client.id,
                                selectedAddressIndex,
                                "city",
                                event.target.value,
                              );
                              updateShippingClientField(
                                client.id,
                                "city",
                                event.target.value,
                              );
                            }}
                            placeholder="Não informado"
                            disabled={!client}
                          />
                        </label>
                        <label>
                          <small>Estado</small>
                          <input
                            maxLength={2}
                            value={
                              selectedAddress?.state || client?.state || ""
                            }
                            onChange={(event) => {
                              if (!client) return;
                              const value = event.target.value.toUpperCase();
                              updateShippingAddress(
                                client.id,
                                selectedAddressIndex,
                                "state",
                                value,
                              );
                              updateShippingClientField(
                                client.id,
                                "state",
                                value,
                              );
                            }}
                            placeholder="UF"
                            disabled={!client}
                          />
                        </label>
                      </div>
                    </div>

                    <div className="sentDeliveryCard editableDeliveryCard shippingMethodCard">
                      <span>Forma de envio</span>
                      <label>
                        <small>Modalidade</small>
                        <SysSelect
                          value={
                            isMarketplaceSale(sale)
                              ? sale.marketplace || ""
                              : sale.shippingMethod || ""
                          }
                          disabled={isMarketplaceSale(sale)}
                          onChange={(event) =>
                            changeShippingMethod(
                              sale.id,
                              event.target.value as V["shippingMethod"],
                            )
                          }
                        >
                          <option value="" disabled>
                            Selecione...
                          </option>
                          <option>Correios</option>
                          <option>Correios Sedex</option>
                          <option>Correios PAC</option>
                          <option>Correios Mini</option>
                          <option>Loggi</option>
                          <option>Jadlog</option>
                          <option>Uber/Pessoalmente</option>
                          <option>À definir</option>
                          <option>TikTok Shop</option>
                          <option>Shopee</option>
                        </SysSelect>
                      </label>
                      <small>
                        {isMarketplaceSale(sale)
                          ? "Definido automaticamente pela origem da venda."
                          : "Você pode ajustar antes do despacho."}
                      </small>
                    </div>
                    {mandaBemEligibleSale(sale) ? (
                      <div className="sentDeliveryCard mandaBemDeliveryCard">
                        <span>MandaBem</span>
                        <b>
                          {sale.mandaBem?.envioId
                            ? `Envio #${sale.mandaBem.envioId}`
                            : "Etiqueta de envio"}
                        </b>
                        <small>
                          Os dados do cliente, endereço e peso serão preenchidos
                          automaticamente.
                        </small>
                        <button
                          type="button"
                          className="mandaBemGenerateButton"
                          onClick={() => openMandaBemLabel(sale)}
                        >
                          {sale.mandaBem?.envioId
                            ? "Gerar novo envio"
                            : "Gerar etiqueta de envio"}
                        </button>
                      </div>
                    ) : null}
                  </div>
                )}
              </details>
            </div>
          );
        })}
        {!list.length ? <p>Nenhum pedido nesta lista.</p> : null}
      </div>
    </div>

    {labelSale ? (
      <div className="overlay">
        <div className="systemDialog mandaBemLabelDialog">
          <header>
            <div>
              <small>MANDA BEM</small>
              <h2>Gerar etiqueta de envio</h2>
            </div>
            <button
              type="button"
              aria-label="Fechar geração de etiqueta"
              onClick={() => {
                if (!labelBusy) setLabelSale(null);
              }}
            >
              <X />
            </button>
          </header>

          <p>
            Pedido #{orderNo(labelSale.id)} · {saleCustomer(labelSale, d)}
          </p>

          {labelError ? (
            <div className="mandaBemError">{labelError}</div>
          ) : null}

          <div className="mandaBemLabelScroll">
            <section className="mandaBemFormSection">
              <h3>Dados do envio</h3>
              <div className="mandaBemFormGrid">
                <label>
                  <span>Destinatário *</span>
                  <input
                    value={labelDraft.destinatario}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        destinatario: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Forma de envio *</span>
                  <SysSelect
                    value={labelDraft.forma_envio}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        forma_envio: e.target.value,
                      }))
                    }
                  >
                    <option value="PAC">PAC</option>
                    <option value="SEDEX">SEDEX</option>
                    <option value="PACMINI">Mini Envios</option>
                    <option value="LOGGI">Loggi</option>
                  </SysSelect>
                </label>
                <label>
                  <span>CEP *</span>
                  <input
                    value={labelDraft.cep}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        cep: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Logradouro *</span>
                  <input
                    value={labelDraft.logradouro}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        logradouro: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Número *</span>
                  <input
                    value={labelDraft.numero}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        numero: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Complemento</span>
                  <input
                    value={labelDraft.complemento}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        complemento: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Bairro *</span>
                  <input
                    value={labelDraft.bairro}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        bairro: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Cidade *</span>
                  <input
                    value={labelDraft.cidade}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        cidade: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Estado *</span>
                  <input
                    maxLength={2}
                    value={labelDraft.estado}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        estado: e.target.value.toUpperCase(),
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Peso *</span>
                  <SysSelect
                    value={labelDraft.peso}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        peso: e.target.value,
                      }))
                    }
                  >
                    <option value="0.3">Até 300 g</option>
                    <option value="1">De 300 g a 1 kg</option>
                    <option value="2">De 1 a 2 kg</option>
                  </SysSelect>
                </label>
              </div>
            </section>

            <section className="mandaBemFormSection">
              <h3>Campos opcionais</h3>
              <div className="mandaBemFormGrid">
                <label>
                  <span>E-mail</span>
                  <input
                    type="email"
                    value={labelDraft.email}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        email: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>CPF destinatário</span>
                  <input
                    value={labelDraft.cpf_destinatario}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        cpf_destinatario: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Seguro / valor declarado</span>
                  <input
                    inputMode="decimal"
                    value={labelDraft.valor_seguro}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        valor_seguro: e.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Observação</span>
                  <input
                    maxLength={30}
                    value={labelDraft.observacao}
                    onChange={(e) =>
                      setLabelDraft((current) => ({
                        ...current,
                        observacao: e.target.value,
                      }))
                    }
                  />
                </label>
              </div>
            </section>

            <section className="mandaBemFormSection">
              <div className="mandaBemSectionTitle">
                <h3>Medidas da caixa</h3>
                <small>Opcionais</small>
              </div>
              <div className="mandaBemDimensions">
                {([
                  ["altura", "Altura"],
                  ["comprimento", "Comprimento"],
                  ["largura", "Largura"],
                ] as const).map(([field, label]) => (
                  <label key={field}>
                    <span>{label}</span>
                    <input
                      inputMode="decimal"
                      value={labelDraft[field]}
                      onChange={(e) =>
                        setLabelDraft((current) => ({
                          ...current,
                          [field]: e.target.value,
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
            </section>
          </div>

          <footer className="mandaBemLabelFooter">
            <button
              type="button"
              disabled={labelBusy}
              onClick={() => setLabelSale(null)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="primary"
              disabled={labelBusy}
              onClick={generateMandaBemShipment}
            >
              {labelBusy ? "Gerando..." : "Gerar envio no MandaBem"}
            </button>
          </footer>
        </div>
      </div>
    ) : null}
    </>
  );
}

function MandaBem({
  d,
  set,
  notify,
}: {
  d: D;
  set: any;
  notify: (s: string) => void;
}) {
  const [section, setSection] = useState<
    "overview" | "quote" | "generate" | "labels" | "tracking" | "balance"
  >("overview");
  const [status, setStatus] = useState<any>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [quoteResult, setQuoteResult] = useState<any>(null);
  const [quote, setQuote] = useState({
    cep_origem: "",
    cep_destino: "",
    servico: "PAC",
    peso: "0.3",
    valor_seguro: "",
    altura: "",
    largura: "",
    comprimento: "",
  });
  const firstDay = today().slice(0, 8) + "01";
  const [labelDates, setLabelDates] = useState({
    start_date: firstDay,
    end_date: today(),
  });
  const [labels, setLabels] = useState<any[]>([]);
  const [trackingKey, setTrackingKey] = useState("");
  const [tracking, setTracking] = useState<any>(null);
  const [generateSaleId, setGenerateSaleId] = useState("");
  const [generateBusy, setGenerateBusy] = useState(false);

  useEffect(() => {
    mandaBemRequest("status")
      .then((result) => {
        setStatus(result);
        if (result?.originCep) {
          setQuote((current) => ({
            ...current,
            cep_origem: current.cep_origem || result.originCep,
          }));
        }
      })
      .catch((err) => setError(err?.message || "Falha ao consultar MandaBem."));
  }, []);

  async function runQuote() {
    setBusy("quote");
    setError("");
    setQuoteResult(null);
    try {
      const result = await mandaBemRequest("quote", quote);
      setQuoteResult(mandaBemResult(result));
    } catch (err: any) {
      setError(err?.message || "Não foi possível realizar a cotação.");
    } finally {
      setBusy("");
    }
  }

  async function loadLabels() {
    setBusy("labels");
    setError("");
    try {
      const result = await mandaBemRequest("shipments", labelDates);
      setLabels(mandaBemShipmentRows(result));
    } catch (err: any) {
      setError(err?.message || "Não foi possível consultar as etiquetas.");
    } finally {
      setBusy("");
    }
  }

  async function loadTracking() {
    const key = trackingKey.trim();
    if (!key) return;
    setBusy("tracking");
    setError("");
    setTracking(null);
    try {
      const numeric = /^\d+$/.test(key);
      const result = await mandaBemRequest("shipment", numeric
        ? { id: key }
        : { ref_id: key.replace(/^#/, "") });
      const data = mandaBemResult(result)?.dados || mandaBemResult(result);
      setTracking(data);
      const localSale = d.sales.find(
        (sale) =>
          String(sale.mandaBem?.envioId || "") === String(data?.envio_id || "") ||
          orderNo(sale.id) === String(key).replace(/^#/, ""),
      );
      if (localSale && data) {
        set((state: D) => ({
          ...state,
          sales: state.sales.map((sale) =>
            sale.id === localSale.id
              ? {
                  ...sale,
                  mandaBem: {
                    ...sale.mandaBem,
                    envioId: String(data.envio_id || sale.mandaBem?.envioId || ""),
                    status: data.status || sale.mandaBem?.status,
                    tracking: data.etiqueta || sale.mandaBem?.tracking,
                  },
                }
              : sale,
          ),
        }));
      }
    } catch (err: any) {
      setError(err?.message || "Não foi possível acompanhar o envio.");
    } finally {
      setBusy("");
    }
  }

  async function generateFromHub() {
    const sale = d.sales.find((item) => item.id === Number(generateSaleId));
    if (!sale) {
      setError("Selecione um pedido para gerar o envio.");
      return;
    }
    const client = d.clients.find((item) => item.id === sale.clientId);
    const address = client?.addresses[0];
    if (
      !client?.cep ||
      !address?.value ||
      !client?.number ||
      !(address?.district || client?.district) ||
      !(address?.city || client?.city) ||
      !(address?.state || client?.state)
    ) {
      setError(
        "O pedido selecionado não possui todos os dados obrigatórios de entrega. Complete-os em Controle de envios.",
      );
      return;
    }

    setGenerateBusy(true);
    setError("");
    try {
      const averagePrice = Math.max(
        0.01,
        Number(sale.total || 0) / Math.max(1, sale.items.length),
      );
      const response = await mandaBemRequest("generate", {
        destinatario: saleCustomer(sale, d),
        forma_envio: mandaBemServiceFromSale(sale),
        cep: client.cep,
        logradouro: address.value,
        numero: client.number,
        complemento: address.complement || client.complement || "",
        bairro: address.district || client.district || "",
        cidade: address.city || client.city || "",
        estado: address.state || client.state || "",
        peso: mandaBemSuggestedWeight(sale),
        cpf_destinatario: client.cpf || "",
        ref_id: orderNo(sale.id),
        integration: "DAF Splits",
        produtos: sale.items.map((item) => {
          return {
            nome: `${saleItemName(item, d)} · ${item.ml} ml${item.isApc ? " · APC" : ""}`,
            quantidade: 1,
            preco: Number(averagePrice.toFixed(2)),
          };
        }),
      });
      const result = mandaBemResult(response);
      if (String(result?.sucesso || "").toLowerCase() === "false") {
        throw new Error(result?.erro || "A MandaBem recusou a geração do envio.");
      }
      const envioId = String(result?.envio_id || result?.id || "");
      set((state: D) => ({
        ...state,
        sales: state.sales.map((item) =>
          item.id === sale.id
            ? {
                ...item,
                mandaBem: {
                  envioId,
                  service: mandaBemServiceFromSale(sale),
                  status: result?.mensagem || "Envio gerado",
                  createdAt: today(),
                },
              }
            : item,
        ),
      }));
      notify(
        envioId
          ? `Envio MandaBem #${envioId} gerado para o pedido #${orderNo(sale.id)}.`
          : `Envio MandaBem gerado para o pedido #${orderNo(sale.id)}.`,
      );
      setGenerateSaleId("");
    } catch (err: any) {
      setError(err?.message || "Não foi possível gerar o envio.");
    } finally {
      setGenerateBusy(false);
    }
  }

  const eligibleHubSales = d.sales.filter(
    (sale) =>
      sale.status !== "cancelled" &&
      sale.prepared &&
      !sale.sent &&
      mandaBemEligibleSale(sale),
  );

  const generatedSales = d.sales.filter((sale) => sale.mandaBem?.envioId);

  return (
    <div className="mandaBemHub">
      <div className="panel mandaBemHero">
        <div>
          <small>INTEGRAÇÃO LOGÍSTICA</small>
          <h2>MandaBem</h2>
          <p>
            Cotações, envios, etiquetas e acompanhamento sem sair do Sistema DAF.
          </p>
        </div>
        <div
          className={
            "mandaBemConnection " + (status?.configured ? "connected" : "")
          }
        >
          <span />
          {status?.configured
            ? "API configurada"
            : "API aguardando credenciais"}
        </div>
      </div>

      <div className="mandaBemNav">
        {([
          ["overview", "Visão geral"],
          ["quote", "Cotação"],
          ["generate", "Gerar envio"],
          ["labels", "Etiquetas"],
          ["tracking", "Acompanhamento"],
          ["balance", "Saldo e recarga"],
        ] as const).map(([id, label]) => (
          <button
            type="button"
            key={id}
            className={section === id ? "active" : ""}
            onClick={() => {
              setSection(id);
              setError("");
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {error ? <div className="mandaBemError">{error}</div> : null}

      {section === "overview" ? (
        <div className="mandaBemOverviewGrid">
          <div className="panel">
            <span>Envios vinculados</span>
            <b>{generatedSales.length}</b>
            <small>Pedidos do DAF já enviados para a MandaBem.</small>
          </div>
          <div className="panel">
            <span>Aguardando envio</span>
            <b>
              {
                d.sales.filter(
                  (sale) =>
                    sale.prepared &&
                    !sale.sent &&
                    mandaBemEligibleSale(sale) &&
                    !sale.mandaBem?.envioId,
                ).length
              }
            </b>
            <small>Correios ou Loggi ainda sem envio MandaBem.</small>
          </div>
          <div className="panel">
            <span>Integração</span>
            <b>{status?.configured ? "Ativa" : "Pendente"}</b>
            <small>
              {status?.configured
                ? "Credenciais protegidas no servidor."
                : "Configure API ID e Token nas variáveis da Vercel."}
            </small>
          </div>
          <div className="panel mandaBemOverviewWide">
            <b>Fluxo integrado</b>
            <p>
              Gere o envio diretamente no Controle de envios. O número gerado
              fica vinculado ao pedido e pode ser acompanhado nesta área.
            </p>
          </div>
        </div>
      ) : null}

      {section === "quote" ? (
        <div className="panel mandaBemWorkspace">
          <div className="panelHeading">
            <div>
              <h2>Cotação de frete</h2>
              <p>Consulte valores diretamente na API da MandaBem.</p>
            </div>
          </div>
          <div className="mandaBemFormGrid">
            <label>
              <span>CEP de origem</span>
              <input
                value={quote.cep_origem}
                onChange={(e) =>
                  setQuote((current) => ({
                    ...current,
                    cep_origem: e.target.value,
                  }))
                }
              />
            </label>
            <label>
              <span>CEP de destino</span>
              <input
                value={quote.cep_destino}
                onChange={(e) =>
                  setQuote((current) => ({
                    ...current,
                    cep_destino: e.target.value,
                  }))
                }
              />
            </label>
            <label>
              <span>Serviço</span>
              <SysSelect
                value={quote.servico}
                onChange={(e) =>
                  setQuote((current) => ({
                    ...current,
                    servico: e.target.value,
                  }))
                }
              >
                <option value="PAC">PAC</option>
                <option value="SEDEX">SEDEX</option>
                <option value="PACMINI">Mini Envios</option>
                <option value="LOGGI">Loggi</option>
              </SysSelect>
            </label>
            <label>
              <span>Peso</span>
              <SysSelect
                value={quote.peso}
                onChange={(e) =>
                  setQuote((current) => ({ ...current, peso: e.target.value }))
                }
              >
                <option value="0.3">Até 300 g</option>
                <option value="1">Até 1 kg</option>
                <option value="2">Até 2 kg</option>
              </SysSelect>
            </label>
            <label>
              <span>Seguro</span>
              <input
                inputMode="decimal"
                value={quote.valor_seguro}
                onChange={(e) =>
                  setQuote((current) => ({
                    ...current,
                    valor_seguro: e.target.value,
                  }))
                }
              />
            </label>
          </div>
          <div className="mandaBemDimensions">
            {([
              ["altura", "Altura"],
              ["largura", "Largura"],
              ["comprimento", "Comprimento"],
            ] as const).map(([field, label]) => (
              <label key={field}>
                <span>{label} (opcional)</span>
                <input
                  value={quote[field]}
                  onChange={(e) =>
                    setQuote((current) => ({
                      ...current,
                      [field]: e.target.value,
                    }))
                  }
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            className="primary mandaBemActionButton"
            disabled={busy === "quote"}
            onClick={runQuote}
          >
            {busy === "quote" ? "Cotando..." : "Consultar frete"}
          </button>

          {quoteResult ? (
            <div className="mandaBemResult">
              {["PAC", "SEDEX", "PACMINI", "LOGGI"]
                .filter((service) => quoteResult?.[service])
                .map((service) => (
                  <div key={service}>
                    <b>{service}</b>
                    <span>
                      R$ {String(quoteResult[service]?.valor || "—")} ·{" "}
                      {quoteResult[service]?.prazo || "—"} dia(s)
                    </span>
                  </div>
                ))}
              {quoteResult?.erro ? <small>{quoteResult.erro}</small> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {section === "generate" ? (
        <div className="panel mandaBemWorkspace">
          <div className="panelHeading">
            <div>
              <h2>Gerar novo envio</h2>
              <p>
                Selecione um pedido preparado. Os dados do cliente e o peso são
                preenchidos automaticamente.
              </p>
            </div>
          </div>
          <div className="mandaBemGenerateWorkspace">
            <label>
              <span>Pedido</span>
              <SysSelect
                value={generateSaleId}
                onChange={(e) => setGenerateSaleId(e.target.value)}
              >
                <option value="">Selecione...</option>
                {eligibleHubSales.map((sale) => (
                  <option key={sale.id} value={sale.id}>
                    #{orderNo(sale.id)} · {saleCustomer(sale, d)} ·{" "}
                    {sale.shippingMethod || "Envio"}
                  </option>
                ))}
              </SysSelect>
            </label>

            {generateSaleId ? (() => {
              const sale = d.sales.find(
                (item) => item.id === Number(generateSaleId),
              );
              if (!sale) return null;
              const client = d.clients.find(
                (item) => item.id === sale.clientId,
              );
              const address = client?.addresses[0];
              return (
                <div className="mandaBemGeneratePreview">
                  <div>
                    <span>Destinatário</span>
                    <b>{saleCustomer(sale, d)}</b>
                  </div>
                  <div>
                    <span>Forma de envio</span>
                    <b>{mandaBemServiceFromSale(sale)}</b>
                  </div>
                  <div>
                    <span>Peso sugerido</span>
                    <b>
                      {mandaBemSuggestedWeight(sale) === 0.3
                        ? "Até 300 g"
                        : mandaBemSuggestedWeight(sale) === 1
                          ? "De 300 g a 1 kg"
                          : "De 1 a 2 kg"}
                    </b>
                  </div>
                  <div>
                    <span>Destino</span>
                    <b>
                      {address?.value || "Endereço não informado"}
                      {client?.number ? `, ${client.number}` : ""}
                    </b>
                  </div>
                </div>
              );
            })() : null}

            <button
              type="button"
              className="primary mandaBemActionButton"
              disabled={!generateSaleId || generateBusy}
              onClick={generateFromHub}
            >
              {generateBusy ? "Gerando..." : "Gerar envio no MandaBem"}
            </button>
          </div>
        </div>
      ) : null}

      {section === "labels" ? (
        <div className="panel mandaBemWorkspace">
          <div className="panelHeading">
            <div>
              <h2>Etiquetas e envios criados</h2>
              <p>Consulte os registros da MandaBem por período.</p>
            </div>
          </div>
          <div className="mandaBemDateFilter">
            <label>
              <span>De</span>
              <DateInput
                value={labelDates.start_date}
                onChange={(e) =>
                  setLabelDates((current) => ({
                    ...current,
                    start_date: e.target.value,
                  }))
                }
              />
            </label>
            <label>
              <span>Até</span>
              <DateInput
                value={labelDates.end_date}
                onChange={(e) =>
                  setLabelDates((current) => ({
                    ...current,
                    end_date: e.target.value,
                  }))
                }
              />
            </label>
            <button
              type="button"
              className="primary"
              disabled={busy === "labels"}
              onClick={loadLabels}
            >
              {busy === "labels" ? "Consultando..." : "Buscar"}
            </button>
          </div>
          <div className="mandaBemTableWrap">
            <table>
              <thead>
                <tr>
                  <th>Envio</th>
                  <th>Destinatário</th>
                  <th>Etiqueta / rastreio</th>
                  <th>Status</th>
                  <th>Destino</th>
                </tr>
              </thead>
              <tbody>
                {labels.map((row, index) => (
                  <tr key={String(row.envio_id || index)}>
                    <td>#{row.envio_id || "—"}</td>
                    <td>{row.destinatario || "—"}</td>
                    <td>{row.etiqueta || "—"}</td>
                    <td>{row.status || "—"}</td>
                    <td>
                      {[row.cidade, row.estado].filter(Boolean).join(" / ") ||
                        "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!labels.length ? (
              <p className="empty">Nenhum envio consultado neste período.</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {section === "tracking" ? (
        <div className="panel mandaBemWorkspace">
          <div className="panelHeading">
            <div>
              <h2>Acompanhamento</h2>
              <p>Busque pelo ID do envio MandaBem ou referência do pedido.</p>
            </div>
          </div>
          <div className="mandaBemTrackingSearch">
            <input
              value={trackingKey}
              onChange={(e) => setTrackingKey(e.target.value)}
              placeholder="ID do envio ou número do pedido"
            />
            <button
              type="button"
              className="primary"
              disabled={busy === "tracking"}
              onClick={loadTracking}
            >
              {busy === "tracking" ? "Consultando..." : "Consultar"}
            </button>
          </div>
          {tracking ? (
            <div className="mandaBemTrackingCard">
              <div>
                <span>Envio</span>
                <b>#{tracking.envio_id || "—"}</b>
              </div>
              <div>
                <span>Status</span>
                <b>{tracking.status || "Não informado"}</b>
              </div>
              <div>
                <span>Etiqueta / rastreio</span>
                <b>{tracking.etiqueta || "Não disponível"}</b>
              </div>
              <div>
                <span>Destinatário</span>
                <b>{tracking.destinatario || "—"}</b>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {section === "balance" ? (
        <div className="panel mandaBemWorkspace mandaBemBalance">
          <div>
            <small>SALDO E RECARGA</small>
            <h2>Pagamentos MandaBem</h2>
            <p>
              A documentação pública atual da API não disponibiliza um endpoint
              de consulta de saldo ou recarga. A estrutura desta área já fica
              reservada para integrar assim que a MandaBem disponibilizar esse
              método para sua conta.
            </p>
          </div>
          <button
            type="button"
            className="primary"
            onClick={() =>
              window.open(
                "https://mandabem.com.br/login",
                "_blank",
                "noopener,noreferrer",
              )
            }
          >
            Abrir pagamentos no MandaBem
          </button>
        </div>
      ) : null}
    </div>
  );
}

function FieldView({ label, value }: { label: string; value?: string }) {
  return (
    <label>
      <span>{label}</span>
      <input readOnly value={value || "Não informado"} />
    </label>
  );
}

function Receivables({
  d,
  set,
  edit,
  notify,
}: {
  d: D;
  set: any;
  edit: (id: number) => void;
  notify: (message: string) => void;
}) {
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [paymentSale, setPaymentSale] = useState<V | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const allPendingSales = d.sales
    .filter(
      (sale) =>
        sale.status !== "cancelled" &&
        !isNoCost(sale) &&
        !isMarketplaceSale(sale) &&
        sale.paid < sale.total,
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  const pendingSales = allPendingSales.filter(
    (sale) =>
      !overdueOnly ||
      ((sale.installments || []).length
        ? (sale.installments || []).some(
            (installment) =>
              !installment.paid &&
              Boolean(installment.date) &&
              installment.date < today(),
          )
        : Boolean(sale.dueDate) && sale.dueDate! < today()),
  );
  const directTotal = allPendingSales.reduce(
    (sum, sale) => sum + amountDue(sale),
    0,
  );
  const overdueCount = allPendingSales.filter((sale) =>
    (sale.installments || []).length
      ? (sale.installments || []).some(
          (installment) =>
            !installment.paid &&
            Boolean(installment.date) &&
            installment.date < today(),
        )
      : Boolean(sale.dueDate) && sale.dueDate! < today(),
  ).length;

  const [historySale, setHistorySale] = useState<V | null>(null);
  const [paymentDate, setPaymentDate] = useState(today());
  function recordPayment(sale: V) {
    setPaymentSale(sale);
    setPaymentAmount("");
    setPaymentDate(today());
    setPaymentError("");
  }

  function confirmPayment() {
    if (!paymentSale) return;
    const amount = parseDecimal(paymentAmount);
    const remaining = Math.max(0, paymentSale.total - paymentSale.paid);
    if (!Number.isFinite(amount) || amount <= 0) {
      setPaymentError("Informe um valor de pagamento válido.");
      return;
    }
    if (amount > remaining + 0.01) {
      setPaymentError(`O valor não pode ultrapassar o saldo de ${brl(remaining)}.`);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || paymentDate > today()) {
      setPaymentError("Informe a data do pagamento (hoje ou uma data passada).");
      return;
    }

    set((x: D) => ({
      ...x,
      sales: x.sales.map((sale) => {
        if (sale.id !== paymentSale.id) return sale;
        const paid = Math.min(sale.total, sale.paid + amount);
        const scheduleTotal = (sale.installments || []).reduce(
          (n, installment) => n + installment.amount,
          0,
        );
        const paidTowardSchedule = Math.max(
          0,
          paid - Math.max(0, sale.total - scheduleTotal),
        );
        let accumulated = 0;
        const installments = (sale.installments || []).map((installment) => {
          accumulated += installment.amount;
          return {
            ...installment,
            paid: accumulated <= paidTowardSchedule + 0.01,
          };
        });
        const registered = Math.min(amount, sale.total - sale.paid);
        return {
          ...sale,
          paid,
          installments,
          paymentHistory: [
            ...(sale.paymentHistory || []),
            { date: paymentDate, amount: registered, recordedAt: new Date().toISOString() },
          ],
        };
      }),
    }));

    notify(
      amount >= remaining
        ? `Pedido #${orderNo(paymentSale.id)} quitado.`
        : `Pagamento de ${brl(amount)} lançado no pedido #${orderNo(paymentSale.id)}.`,
    );
    setPaymentSale(null);
    setPaymentAmount("");
    setPaymentError("");
  }

  return (
    <>
      <Cards
        v={[
          [brl(directTotal), "Total a receber"],
          [String(allPendingSales.length), "Vendas pendentes"],
          [String(overdueCount), "Vendas vencidas"],
        ]}
      />
      <div className="panel table">
        <div className="receivableHeader">
          <div>
            <h2>Vendas a receber</h2>
            <p>Apenas vendas diretas pendentes, independentemente do mês.</p>
          </div>
          <button
            type="button"
            className={overdueOnly ? "overdueFilter active" : "overdueFilter"}
            onClick={() => setOverdueOnly((current) => !current)}
          >
            <SlidersHorizontal /> {overdueOnly ? "Mostrando vencidas" : "Filtrar vencidas"}
          </button>
        </div>
        <table>
          <thead>
            <tr>
              <th>Pedido</th>
              <th>Cliente</th>
              <th>Data da venda</th>
              <th>Falta pagar</th>
              <th>Próximos pagamentos</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {pendingSales.map((sale) => (
              <tr key={sale.id}>
                <td>#{orderNo(sale.id)}</td>
                <td>{saleCustomer(sale, d)}</td>
                <td>{dateBR(sale.date)}</td>
                <td><b>{brl(amountDue(sale))}</b></td>
                <td>
                  {sale.installments?.length ? (
                    sale.installments
                      .filter((installment) => !installment.paid)
                      .map((installment, index) => (
                        <small key={index}>
                          {installment.date ? dateBR(installment.date) : "Sem data"} — {brl(installment.amount)}
                        </small>
                      ))
                  ) : (
                    <small>Não informado</small>
                  )}
                </td>
                <td>
                  <div className="tableActions">
                    <button
                      className="iconButton payButton"
                      onClick={() => recordPayment(sale)}
                    >
                      <Wallet /> Dar baixa
                    </button>
                    <button className="iconButton" onClick={() => edit(sale.id)}>
                      <Pencil /> Editar
                    </button>
                    <button className="iconButton" onClick={() => setHistorySale(sale)}>
                      <HistoryIcon /> Histórico
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!pendingSales.length ? (
          <p className="empty">
            {overdueOnly
              ? "Nenhuma venda direta vencida."
              : "Nenhuma venda direta pendente."}
          </p>
        ) : null}
      </div>

      {paymentSale ? (
        <div className="overlay">
          <form
            className="systemDialog paymentEntryDialog"
            onSubmit={(event) => {
              event.preventDefault();
              confirmPayment();
            }}
          >
            <header>
              <div>
                <small>BAIXA DE RECEBIMENTO</small>
                <h2>Registrar pagamento</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPaymentSale(null);
                  setPaymentError("");
                }}
                aria-label="Fechar"
              >
                <X />
              </button>
            </header>
            <div className="paymentEntrySummary">
              <span>
                Pedido <b>#{orderNo(paymentSale.id)}</b>
              </span>
              <span>
                Cliente <b>{saleCustomer(paymentSale, d)}</b>
              </span>
              <span>
                Saldo atual <b>{brl(paymentSale.total - paymentSale.paid)}</b>
              </span>
            </div>
            <label>
              <span>Data do pagamento</span>
              <DateInput
                value={paymentDate}
                max={today()}
                onChange={(event) => {
                  setPaymentDate(event.target.value);
                  setPaymentError("");
                }}
                aria-label="Data do pagamento"
              />
            </label>
            <label>
              <span>Quanto o cliente pagou?</span>
              <input
                autoFocus
                type="text"
                inputMode="decimal"
                value={paymentAmount}
                onChange={(event) => {
                  setPaymentAmount(event.target.value);
                  setPaymentError("");
                }}
                placeholder="0,00"
              />
            </label>
            {paymentError ? <p className="paymentEntryError">{paymentError}</p> : null}
            <footer>
              <button
                type="button"
                onClick={() => {
                  setPaymentSale(null);
                  setPaymentError("");
                }}
              >
                Cancelar
              </button>
              <button type="submit" className="primary">
                Confirmar pagamento
              </button>
            </footer>
          </form>
        </div>
      ) : null}
      {historySale ? (
        <PaymentHistoryDialog
          sale={d.sales.find((sale) => sale.id === historySale.id) || historySale}
          d={d}
          close={() => setHistorySale(null)}
        />
      ) : null}
    </>
  );
}

/** Histórico de pagamentos de uma venda a receber. */
function PaymentHistoryDialog({ sale, d, close }: { sale: V; d: D; close: () => void }) {
  const history = [...(sale.paymentHistory || [])].sort(
    (a, b) => a.date.localeCompare(b.date) || String(a.recordedAt || "").localeCompare(String(b.recordedAt || "")),
  );
  const registered = history.reduce((sum, entry) => sum + entry.amount, 0);
  // Valor pago antes do histórico existir (entrada na venda ou baixas antigas).
  const untracked = Math.max(0, Math.round((sale.paid - registered) * 100) / 100);
  const remaining = Math.max(0, sale.total - sale.paid);
  let running = untracked;
  return (
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="systemDialog paymentHistoryDialog" role="dialog" aria-labelledby="payment-history-title">
        <header>
          <div>
            <small>VENDAS A RECEBER</small>
            <h2 id="payment-history-title">Histórico de pagamentos</h2>
            <p>
              Pedido #{orderNo(sale.id)} · {saleCustomer(sale, d)} · venda de {dateBR(sale.date)}
            </p>
          </div>
          <button type="button" onClick={close} aria-label="Fechar">
            <X />
          </button>
        </header>
        <div className="paymentHistorySummary">
          <div>
            <span>Total da venda</span>
            <b>{brl(sale.total)}</b>
          </div>
          <div>
            <span>Já pago</span>
            <b className="ok">{brl(sale.paid)}</b>
          </div>
          <div>
            <span>Falta pagar</span>
            <b className={remaining > 0 ? "danger" : "ok"}>{brl(remaining)}</b>
          </div>
        </div>
        <div className="paymentHistoryList">
          {!history.length && !untracked ? (
            <p className="empty">Nenhum pagamento registrado ainda.</p>
          ) : null}
          {untracked > 0 ? (
            <div className="paymentHistoryRow untracked">
              <span>
                <b>Sem data registrada</b>
                <small>Pago na venda ou antes de o histórico existir</small>
              </span>
              <span>
                <b>{brl(untracked)}</b>
                <small>saldo depois: {brl(Math.max(0, sale.total - untracked))}</small>
              </span>
            </div>
          ) : null}
          {history.map((entry, index) => {
            running += entry.amount;
            return (
              <div key={index} className="paymentHistoryRow">
                <span>
                  <b>{dateBR(entry.date)}</b>
                  <small>
                    {entry.recordedAt
                      ? `Baixa registrada em ${new Date(entry.recordedAt).toLocaleString("pt-BR", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}`
                      : "Baixa registrada"}
                  </small>
                </span>
                <span>
                  <b>{brl(entry.amount)}</b>
                  <small>saldo depois: {brl(Math.max(0, sale.total - running))}</small>
                </span>
              </div>
            );
          })}
        </div>
        {sale.installments?.length ? (
          <div className="paymentHistoryInstallments">
            <h3>Parcelas combinadas</h3>
            {sale.installments.map((installment, index) => (
              <div key={index}>
                <span>{installment.date ? dateBR(installment.date) : "Sem data"}</span>
                <span>{brl(installment.amount)}</span>
                <em className={installment.paid ? "ok" : "pending"}>{installment.paid ? "Paga" : "Em aberto"}</em>
              </div>
            ))}
          </div>
        ) : null}
        <footer>
          <button type="button" className="primary" onClick={close}>
            Fechar
          </button>
        </footer>
      </div>
    </div>
  );
}


function Payables({
  d,
  set,
  edit,
  notify,
}: {
  d: D;
  set: any;
  edit: (id: number) => void;
  notify: (message: string) => void;
}) {
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [paymentPurchase, setPaymentPurchase] = useState<B | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentError, setPaymentError] = useState("");

  const allPendingPurchases = d.purchases
    .filter(
      (purchase) =>
        purchase.payment === "À prazo" &&
        Math.max(0, Number(purchase.paid) || 0) <
          Math.max(0, Number(purchase.total) || 0),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  const purchaseIsOverdue = (purchase: B) =>
    (purchase.installments || []).length
      ? (purchase.installments || []).some(
          (installment) =>
            !installment.paid &&
            Boolean(installment.date) &&
            installment.date < today(),
        )
      : Boolean(purchase.dueDate) && purchase.dueDate! < today();

  const pendingPurchases = allPendingPurchases.filter(
    (purchase) => !overdueOnly || purchaseIsOverdue(purchase),
  );

  const totalDue = allPendingPurchases.reduce(
    (sum, purchase) =>
      sum +
      Math.max(
        0,
        Number(purchase.total) - Math.max(0, Number(purchase.paid) || 0),
      ),
    0,
  );

  const overdueCount = allPendingPurchases.filter(purchaseIsOverdue).length;

  function recordPayment(purchase: B) {
    setPaymentPurchase(purchase);
    setPaymentAmount("");
    setPaymentError("");
  }

  function confirmPayment() {
    if (!paymentPurchase) return;
    const amount = parseDecimal(paymentAmount);
    const currentPaid = Math.max(0, Number(paymentPurchase.paid) || 0);
    const remaining = Math.max(0, paymentPurchase.total - currentPaid);

    if (!Number.isFinite(amount) || amount <= 0) {
      setPaymentError("Informe um valor de pagamento válido.");
      return;
    }
    if (amount > remaining + 0.01) {
      setPaymentError(
        `O valor não pode ultrapassar o saldo de ${brl(remaining)}.`,
      );
      return;
    }

    set((state: D) => ({
      ...state,
      purchases: state.purchases.map((purchase) => {
        if (purchase.id !== paymentPurchase.id) return purchase;

        const paid = Math.min(
          purchase.total,
          Math.max(0, Number(purchase.paid) || 0) + amount,
        );
        const scheduleTotal = (purchase.installments || []).reduce(
          (sum, installment) =>
            sum + Math.max(0, Number(installment.amount) || 0),
          0,
        );
        const paidTowardSchedule = Math.max(
          0,
          paid - Math.max(0, purchase.total - scheduleTotal),
        );
        let accumulated = 0;
        const installments = (purchase.installments || []).map(
          (installment) => {
            accumulated += Math.max(0, Number(installment.amount) || 0);
            return {
              ...installment,
              paid: accumulated <= paidTowardSchedule + 0.01,
            };
          },
        );

        return {
          ...purchase,
          paid,
          installments,
        };
      }),
    }));

    notify(
      amount >= remaining
        ? `Compra com ${paymentPurchase.supplier} quitada.`
        : `Pagamento de ${brl(amount)} lançado para ${paymentPurchase.supplier}.`,
    );
    setPaymentPurchase(null);
    setPaymentAmount("");
    setPaymentError("");
  }

  return (
    <>
      <Cards
        v={[
          [brl(totalDue), "Total a pagar"],
          [String(allPendingPurchases.length), "Compras pendentes"],
          [String(overdueCount), "Compras vencidas"],
        ]}
      />

      <div className="panel table payablesPanel">
        <div className="receivableHeader">
          <div>
            <h2>Compras a pagar</h2>
            <p>
              Compras de mercadorias registradas a prazo e ainda não quitadas.
            </p>
          </div>
          <button
            type="button"
            className={overdueOnly ? "overdueFilter active" : "overdueFilter"}
            onClick={() => setOverdueOnly((current) => !current)}
          >
            <SlidersHorizontal />{" "}
            {overdueOnly ? "Mostrando vencidas" : "Filtrar vencidas"}
          </button>
        </div>

        <div className="recordsTableScroll">
          <table>
            <thead>
              <tr>
                <th>Fornecedor</th>
                <th>Compra</th>
                <th>Data da compra</th>
                <th>Falta pagar</th>
                <th>Próximos pagamentos</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {pendingPurchases.map((purchase) => {
                const remaining = Math.max(
                  0,
                  purchase.total - Math.max(0, Number(purchase.paid) || 0),
                );
                return (
                  <tr key={purchase.id}>
                    <td>{purchase.supplier}</td>
                    <td>
                      <b>{purchase.description}</b>
                      <small>{purchase.type}</small>
                    </td>
                    <td>{dateBR(purchase.date)}</td>
                    <td>
                      <b>{brl(remaining)}</b>
                    </td>
                    <td>
                      {purchase.installments?.length ? (
                        purchase.installments
                          .filter((installment) => !installment.paid)
                          .map((installment, index) => (
                            <small key={index}>
                              {installment.date
                                ? dateBR(installment.date)
                                : "Sem data"}{" "}
                              — {brl(installment.amount)}
                            </small>
                          ))
                      ) : purchase.dueDate ? (
                        <small>
                          {dateBR(purchase.dueDate)} — {brl(remaining)}
                        </small>
                      ) : (
                        <small>Não informado</small>
                      )}
                    </td>
                    <td>
                      <div className="tableActions">
                        <button
                          className="iconButton payButton"
                          onClick={() => recordPayment(purchase)}
                        >
                          <Wallet /> Dar baixa
                        </button>
                        <button
                          className="iconButton"
                          onClick={() => edit(purchase.id)}
                        >
                          <Pencil /> Editar compra
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {!pendingPurchases.length ? (
            <p className="empty">
              {overdueOnly
                ? "Nenhuma compra a prazo vencida."
                : "Nenhuma compra a prazo pendente."}
            </p>
          ) : null}
        </div>
      </div>

      {paymentPurchase ? (
        <div className="overlay">
          <form
            className="systemDialog paymentEntryDialog"
            onSubmit={(event) => {
              event.preventDefault();
              confirmPayment();
            }}
          >
            <header>
              <div>
                <small>BAIXA DE PAGAMENTO</small>
                <h2>Registrar pagamento da compra</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPaymentPurchase(null);
                  setPaymentError("");
                }}
                aria-label="Fechar"
              >
                <X />
              </button>
            </header>

            <div className="paymentEntrySummary">
              <span>
                Fornecedor <b>{paymentPurchase.supplier}</b>
              </span>
              <span>
                Compra <b>{paymentPurchase.description}</b>
              </span>
              <span>
                Saldo atual{" "}
                <b>
                  {brl(
                    Math.max(
                      0,
                      paymentPurchase.total -
                        Math.max(0, Number(paymentPurchase.paid) || 0),
                    ),
                  )}
                </b>
              </span>
            </div>

            <label>
              <span>Quanto foi pago agora?</span>
              <input
                autoFocus
                type="text"
                inputMode="decimal"
                value={paymentAmount}
                onChange={(event) => {
                  setPaymentAmount(event.target.value);
                  setPaymentError("");
                }}
                placeholder="0,00"
              />
            </label>

            {paymentError ? (
              <p className="paymentEntryError">{paymentError}</p>
            ) : null}

            <footer>
              <button
                type="button"
                onClick={() => {
                  setPaymentPurchase(null);
                  setPaymentError("");
                }}
              >
                Cancelar
              </button>
              <button type="submit" className="primary">
                Confirmar pagamento
              </button>
            </footer>
          </form>
        </div>
      ) : null}
    </>
  );
}

function PendingPerfumes({
  d,
  set,
  close,
  notify,
}: {
  d: D;
  set: any;
  close: () => void;
  notify: (message: string) => void;
}) {
  const pending = pendingPerfumePurchases(d);
  const [arrivalConfirm, setArrivalConfirm] = useState<B | null>(null);
  const [arrivalBottle, setArrivalBottle] = useState("");
  const [pendingWarning, setPendingWarning] = useState("");

  function requestMarkArrived(purchase: B) {
    setPendingWarning("");
    setArrivalBottle(
      String(
        highestBottleNumber(perfumeRecords(d.products, purchase.perfumeBrand, purchase.perfumeName)) + 1,
      ),
    );
    setArrivalConfirm(purchase);
  }

  function confirmArrival() {
    if (!arrivalConfirm) return;
    const existing = d.products.find(
      (product) =>
        perfumeIdentity(product.brand, product.name) ===
        perfumeIdentity(
          arrivalConfirm.perfumeBrand,
          arrivalConfirm.perfumeName,
        ),
    );
    const firstBottle = Math.max(1, Math.round(Number(arrivalBottle) || 1));
    set((state: D) => receivePerfumePurchase(state, arrivalConfirm.id, today(), firstBottle));
    notify(
      existing
        ? "Perfume recebido e somado ao estoque existente."
        : "Perfume recebido e adicionado ao estoque.",
    );
    setArrivalConfirm(null);
  }

  return (
    <div className="overlay">
      <div className="systemDialog pendingPerfumesDialog">
        <header>
          <div>
            <small>ESTOQUE DE PERFUMES</small>
            <h2>Perfumes pendentes</h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Fechar perfumes pendentes"
          >
            <X />
          </button>
        </header>

        <p className="pendingPerfumesHint">
          Compras que ainda não deram entrada no estoque. Ao confirmar a
          chegada, o sistema atualiza o estoque sem duplicar perfumes já
          cadastrados.
        </p>

        <div className="pendingPerfumesList">
          {pending.map((purchase) => {
            const existing = d.products.find(
              (product) =>
                perfumeIdentity(product.brand, product.name) ===
                perfumeIdentity(
                  purchase.perfumeBrand,
                  purchase.perfumeName,
                ),
            );
            return (
              <article className="pendingPerfumeCard" key={purchase.id}>
                <div className="pendingPerfumeMain">
                  <div>
                    <small>{existing ? "RECOMPRA" : "NOVO PERFUME"}</small>
                    <strong>{purchase.description}</strong>
                    <span>
                      {purchase.qty} frasco(s)
                      {purchase.mlPerBottle
                        ? ` × ${purchase.mlPerBottle} ml`
                        : ""}
                    </span>
                  </div>
                  <span className="purchaseArrivalBadge pending">
                    Aguardando chegada
                  </span>
                </div>
                <div className="pendingPerfumeMeta">
                  <span><b>Compra:</b> {dateBR(purchase.date)}</span>
                  <span><b>Fornecedor:</b> {purchase.supplier}</span>
                  <span><b>Valor:</b> {brl(purchase.total)}</span>
                  <span>
                    <b>Pagamento:</b>{" "}
                    {purchase.payment === "À prazo" ? "À prazo" : "À vista"}
                  </span>
                  {existing ? (
                    <span>
                      <b>Estoque atual:</b>{" "}
                      {existing.stock.toLocaleString("pt-BR", {
                        maximumFractionDigits: 2,
                      })}{" "}
                      ml
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="primary pendingPerfumeArrivedButton"
                  onClick={() => requestMarkArrived(purchase)}
                >
                  <Check /> Marcar como chegou
                </button>
              </article>
            );
          })}
          {!pending.length ? (
            <div className="pendingPerfumesEmpty">
              <Check />
              <strong>Nenhum perfume pendente.</strong>
              <span>Todas as compras de perfumes já deram entrada no estoque.</span>
            </div>
          ) : null}
        </div>

        <footer className="pendingPerfumesFooter">
          <button type="button" className="secondary" onClick={close}>
            Fechar
          </button>
        </footer>
      </div>

      {arrivalConfirm ? (
        <div className="overlay nestedOverlay">
          <div className="systemDialog pendingArrivalConfirmDialog">
            <header>
              <div>
                <small>CONFIRMAR CHEGADA</small>
                <h2>Dar entrada no estoque?</h2>
              </div>
              <button
                type="button"
                onClick={() => setArrivalConfirm(null)}
                aria-label="Fechar confirmação"
              >
                <X />
              </button>
            </header>
            <div className="pendingArrivalConfirmContent">
              <PackageOpen />
              <div>
                <strong>{arrivalConfirm.description}</strong>
                <p>
                  {d.products.some(
                    (product) =>
                      perfumeIdentity(product.brand, product.name) ===
                      perfumeIdentity(
                        arrivalConfirm.perfumeBrand,
                        arrivalConfirm.perfumeName,
                      ),
                  )
                    ? "O novo volume será somado ao cadastro já existente, sem criar outro perfume."
                    : "O perfume será incluído no estoque e passará a ficar disponível no sistema."}{" "}
                  {bottleNumbersLabel(
                    Math.max(
                      highestBottleNumber(
                        perfumeRecords(
                          d.products,
                          arrivalConfirm.perfumeBrand,
                          arrivalConfirm.perfumeName,
                        ),
                      ),
                      Math.max(1, Math.round(Number(arrivalBottle) || 1)) - 1,
                    ),
                    arrivalConfirm.qty,
                  )}
                </p>
                <label className="arrivalBottleField">
                  <span>Numeração do frasco</span>
                  <input
                    inputMode="numeric"
                    value={arrivalBottle}
                    onChange={(event) => setArrivalBottle(event.target.value.replace(/\D/g, ""))}
                    aria-label="Numeração do primeiro frasco desta compra"
                  />
                  <small>
                    Mude se este perfume já teve frascos antes do sistema (ex.: o frasco 1 foi vendido
                    no sistema antigo, então este é o nº 2). Não pode ser menor que o próximo
                    número livre.
                  </small>
                </label>
              </div>
            </div>
            <footer className="pendingArrivalConfirmActions">
              <button
                type="button"
                className="secondary"
                onClick={() => setArrivalConfirm(null)}
              >
                Cancelar
              </button>
              <button type="button" className="primary" onClick={confirmArrival}>
                <Check /> Confirmar chegada
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {pendingWarning ? (
        <div className="overlay nestedOverlay">
          <div className="systemDialog pendingArrivalWarningDialog">
            <header>
              <div>
                <small>ATENÇÃO</small>
                <h2>Não foi possível dar entrada</h2>
              </div>
              <button
                type="button"
                onClick={() => setPendingWarning("")}
                aria-label="Fechar aviso"
              >
                <X />
              </button>
            </header>
            <p className="pendingArrivalWarningText">{pendingWarning}</p>
            <footer className="pendingArrivalConfirmActions">
              <button
                type="button"
                className="primary"
                onClick={() => setPendingWarning("")}
              >
                Entendi
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function StockReport({
  d,
  close,
}: {
  d: D;
  close: () => void;
}) {
  const [apcOnly, setApcOnly] = useState(false);
  const [copied, setCopied] = useState(false);
  const allAvailableProducts = d.products
    .filter((product) => product.stock > 0)
    .sort((a, b) =>
      `${a.brand} ${a.name}`.localeCompare(
        `${b.brand} ${b.name}`,
        "pt-BR",
        { sensitivity: "base" },
      ),
    );
  const availableProducts = allAvailableProducts
    .filter((product) => !apcOnly || product.apc > 0)
    .sort((a, b) =>
      `${a.brand} ${a.name}`.localeCompare(
        `${b.brand} ${b.name}`,
        "pt-BR",
        { sensitivity: "base" },
      ),
    );

  function buildReportText() {
    const generatedAt = new Date().toLocaleString("pt-BR");
    const lines = [
      "DAF SPLITS - RELATÓRIO DE ESTOQUE",
      `Gerado em: ${generatedAt}`,
      "",
      ...availableProducts.map(
        (product, index) =>
          `${index + 1}. ${product.brand} ${product.name} | ${product.stock.toLocaleString(
            "pt-BR",
            { maximumFractionDigits: 2 },
          )} ml | APC: ${product.apc > 0 ? "SIM" : "NÃO"}`,
      ),
      "",
      `Total de perfumes disponíveis: ${availableProducts.length}`,
    ];
    return lines.join("\n");
  }

  async function copyReport() {
    const text = buildReportText();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="overlay">
      <div className="systemDialog stockReportDialog">
        <header>
          <div>
            <small>RELATÓRIO DE ESTOQUE</small>
            <h2>Perfumes disponíveis</h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Fechar relatório de estoque"
          >
            <X />
          </button>
        </header>

        <div className="stockReportToolbar">
          <button
            type="button"
            className={apcOnly ? "active" : ""}
            onClick={() => setApcOnly((current) => !current)}
          >
            <Check />
            {apcOnly
              ? "Mostrando apenas APC disponíveis"
              : `Filtrar APC disponíveis (${allAvailableProducts.filter((p) => p.apc > 0).length})`}
          </button>
        </div>

        <div className="stockReportTableWrap">
          <table className="stockReportTable">
            <thead>
              <tr>
                <th>Perfume</th>
                <th>ML disponíveis</th>
                <th>APC?</th>
              </tr>
            </thead>
            <tbody>
              {availableProducts.map((product) => (
                <tr key={product.id}>
                  <td>{product.brand} {product.name}</td>
                  <td>
                    {product.stock.toLocaleString("pt-BR", {
                      maximumFractionDigits: 2,
                    })} ml
                    <CrmReservedNote product={product} />
                  </td>
                  <td>
                    <b className={product.apc > 0 ? "reportApcYes" : "reportApcNo"}>
                      {product.apc > 0 ? "SIM" : "NÃO"}
                    </b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!availableProducts.length ? (
            <p className="empty">Nenhum perfume disponível no estoque.</p>
          ) : null}
        </div>

        <div className="stockReportSummary">
          {apcOnly ? "Perfumes com APC disponível" : "Total de perfumes disponíveis"}:{" "}
          <b>{availableProducts.length}</b>
        </div>

        <footer className="stockReportFooter">
          <button type="button" onClick={close}>
            Fechar
          </button>
          <button type="button" className="primary" onClick={copyReport}>
            {copied ? <Check /> : <Copy />}
            {copied ? "Copiado" : "Copiar"}
          </button>
        </footer>
      </div>
    </div>
  );
}

const PARTNER_PIE_COLORS = ["#d5aa3d", "#8b5cf6", "#32bf8a", "#ef6670", "#54c7d4", "#f08a4b", "#4ba3ff", "#d76de8"];

function partnerPieSlicePath(startAngle: number, endAngle: number, radius = 54, cx = 60, cy = 60) {
  if (endAngle - startAngle >= 359.999) {
    return `M ${cx} ${cy - radius} A ${radius} ${radius} 0 1 1 ${cx - 0.01} ${cy - radius} Z`;
  }
  const point = (angle: number) => {
    const radians = ((angle - 90) * Math.PI) / 180;
    return [cx + radius * Math.cos(radians), cy + radius * Math.sin(radians)];
  };
  const [x1, y1] = point(startAngle);
  const [x2, y2] = point(endAngle);
  const large = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`;
}

/** Pizza com a participação de cada sócio na sociedade da DAF Splits. */
function PartnerEquityPie({ partners }: { partners: TeamMember[] }) {
  const [active, setActive] = useState<number | null>(null);
  const formatPercent = (value: number) =>
    value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";
  const slices: { key: string; label: string; value: number; color: string }[] = partners
    .map((partner, index) => ({
      key: String(partner.id),
      label: partner.name,
      value: Math.max(0, Number(partner.equityPercent) || 0),
      color: PARTNER_PIE_COLORS[index % PARTNER_PIE_COLORS.length],
    }))
    .filter((slice) => slice.value > 0);
  const assigned = slices.reduce((sum, slice) => sum + slice.value, 0);
  // Diferenças de arredondamento (ex.: 3 × 31,66% + 5% = 99,98%) não viram fatia.
  if (assigned < 99.5) {
    slices.push({
      key: "free",
      label: "Não distribuído",
      value: Math.max(0, 100 - assigned),
      color: "var(--line)",
    });
  }
  const total = slices.reduce((sum, slice) => sum + slice.value, 0) || 1;
  let cursor = 0;
  const arcs = slices.map((slice, index) => {
    const start = (cursor / total) * 360;
    cursor += slice.value;
    const end = (cursor / total) * 360;
    const mid = ((start + end) / 2 - 90) * (Math.PI / 180);
    const offset = active === index ? 3 : 0;
    return {
      ...slice,
      index,
      path: partnerPieSlicePath(start, end),
      dx: offset * Math.cos(mid),
      dy: offset * Math.sin(mid),
      labelX: 60 + 34 * Math.cos(mid),
      labelY: 60 + 34 * Math.sin(mid),
      sweep: end - start,
    };
  });
  const focus = active === null ? null : arcs[active];

  return (
    <div className="panel partnerEquityPanel">
      <div className="dashboardMiniHeader">
        <div>
          <h2>Composição da sociedade</h2>
          <p>Participação de cada sócio na DAF Splits.</p>
        </div>
      </div>
      <div className="partnerEquityBody">
        <svg
          viewBox="0 0 120 120"
          className="partnerEquityPie"
          role="img"
          aria-label="Gráfico de pizza da participação societária"
          onMouseLeave={() => setActive(null)}
        >
          {arcs.map((arc) => (
            <g key={arc.key} transform={`translate(${arc.dx} ${arc.dy})`}>
              <path
                d={arc.path}
                fill={arc.color}
                className={active !== null && active !== arc.index ? "dimmed" : ""}
                onMouseEnter={() => setActive(arc.index)}
                onClick={() => setActive((current) => (current === arc.index ? null : arc.index))}
              />
              {arc.sweep >= 22 ? (
                <text x={arc.labelX} y={arc.labelY} textAnchor="middle" dominantBaseline="central">
                  {Math.round(arc.value)}%
                </text>
              ) : null}
            </g>
          ))}
        </svg>
        <div className="partnerEquityLegend">
          {arcs.map((arc) => (
            <button
              type="button"
              key={arc.key}
              className={active === arc.index ? "active" : ""}
              onMouseEnter={() => setActive(arc.index)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(arc.index)}
              onBlur={() => setActive(null)}
            >
              <i style={{ background: arc.color }} />
              <strong>{arc.label}</strong>
              <b>{formatPercent(arc.value)}</b>
            </button>
          ))}
          <small className="partnerEquityFoot">
            {focus
              ? `${focus.label}: ${formatPercent(focus.value)} da sociedade.`
              : "Passe o mouse ou toque numa fatia para destacar o sócio."}
          </small>
        </div>
      </div>
    </div>
  );
}

function TeamMembers({
  d,
  set,
  notify,
}: {
  d: D;
  set: any;
  notify: (message: string) => void;
}) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [role, setRole] = useState<TeamMemberRole>("partner");
  const [name, setName] = useState("");
  const [equity, setEquity] = useState("0");
  const [salary, setSalary] = useState("0");
  const [commission, setCommission] = useState("0");
  const [position, setPosition] = useState("");

  const partners = d.teamMembers.filter((member) => member.role === "partner");
  const employees = d.teamMembers.filter((member) => member.role === "employee");
  const equityTotal = partners.reduce(
    (sum, member) => sum + Math.max(0, Number(member.equityPercent) || 0),
    0,
  );

  function openNew() {
    setEditingId(null);
    setRole("partner");
    setName("");
    setEquity("0");
    setSalary("0");
    setCommission("0");
    setPosition("");
    setEditorOpen(true);
  }

  function openEdit(member: TeamMember) {
    setEditingId(member.id);
    setRole(member.role);
    setName(member.name);
    setEquity(String(member.equityPercent || 0));
    setSalary(String(member.salary || 0));
    setCommission(String(member.commissionPercent || 0));
    setPosition(member.position || "");
    setEditorOpen(true);
  }

  function saveMember() {
    const cleanName = name.trim();
    if (!cleanName) return;
    set((state: D) => {
      const id = editingId || Math.max(Date.now(), ...state.teamMembers.map((member) => member.id + 1));
      const current = state.teamMembers.find((member) => member.id === editingId);
      let members = editingId
        ? state.teamMembers.map((member) =>
            member.id === editingId
              ? {
                  ...member,
                  name: cleanName,
                  salary:
                    role === "employee" ? Math.max(0, parseDecimal(salary)) : undefined,
                  commissionPercent:
                    role === "employee"
                      ? Math.max(0, parseDecimal(commission))
                      : undefined,
                  position: role === "employee" ? position.trim() : undefined,
                }
              : member,
          )
        : [
            ...state.teamMembers,
            {
              id,
              name: cleanName,
              role,
              equityPercent: role === "partner" ? 0 : undefined,
              salary: role === "employee" ? Math.max(0, parseDecimal(salary)) : undefined,
              commissionPercent:
                role === "employee" ? Math.max(0, parseDecimal(commission)) : undefined,
              position: role === "employee" ? position.trim() : undefined,
              active: true,
            } as TeamMember,
          ];

      if (role === "partner") {
        members = rebalancePartnerEquity(
          members,
          id,
          Math.max(0, parseDecimal(equity)),
        );
      } else if (current?.role === "partner") {
        const remainingPartners = members.filter(
          (member) => member.role === "partner" && member.id !== id,
        );
        if (remainingPartners.length) {
          const first = remainingPartners[0];
          members = rebalancePartnerEquity(
            members,
            first.id,
            Number(first.equityPercent) || 0,
          );
        }
      }
      return { ...state, teamMembers: members };
    });
    setEditorOpen(false);
    notify(editingId ? "Cadastro atualizado." : "Sócio/funcionário cadastrado.");
  }

  return (
    <>
      <div className="teamSummaryGrid">
        <div className="panel teamSummaryCard">
          <span>Sócios</span>
          <b>{partners.length}</b>
          <small>{equityTotal.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% da sociedade cadastrada</small>
        </div>
        <div className="panel teamSummaryCard">
          <span>Funcionários</span>
          <b>{employees.length}</b>
          <small>Cadastros ativos na equipe</small>
        </div>
        <button type="button" className="primary teamNewButton" onClick={openNew}>
          <Plus /> Novo sócio/funcionário
        </button>
      </div>

      {partners.length ? <PartnerEquityPie partners={partners} /> : null}

      <div className="teamMembersGrid">
        {d.teamMembers.map((member) => (
          <article className="panel teamMemberCard" key={member.id}>
            <div className="teamMemberHead">
              <span className={"teamRoleBadge " + member.role}>
                {member.role === "partner" ? "Sócio" : "Funcionário"}
              </span>
              <button type="button" className="iconButton" onClick={() => openEdit(member)}>
                <Pencil /> Editar
              </button>
            </div>
            <h3>{member.name}</h3>
            {member.role === "partner" ? (
              <div className="teamMemberFacts">
                <span>Participação societária</span>
                <b>
                  {(member.equityPercent || 0).toLocaleString("pt-BR", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                  %
                </b>
              </div>
            ) : (
              <div className="teamMemberFacts employee">
                <span><small>Cargo</small><b>{member.position || "Não informado"}</b></span>
                <span><small>Salário</small><b>{brl(member.salary || 0)}</b></span>
                <span><small>Comissão</small><b>{(member.commissionPercent || 0).toLocaleString("pt-BR")}%</b></span>
              </div>
            )}
          </article>
        ))}
      </div>

      {editorOpen ? (
        <div className="overlay nestedOverlay">
          <div className="systemDialog teamEditorDialog">
            <header>
              <div>
                <small>CADASTROS</small>
                <h2>{editingId ? "Editar cadastro" : "Novo sócio/funcionário"}</h2>
              </div>
              <button type="button" onClick={() => setEditorOpen(false)} aria-label="Fechar cadastro">
                <X />
              </button>
            </header>

            {!editingId ? (
              <div className="teamRoleSelector">
                <button type="button" className={role === "partner" ? "active" : ""} onClick={() => setRole("partner")}>
                  Sócio
                </button>
                <button type="button" className={role === "employee" ? "active" : ""} onClick={() => setRole("employee")}>
                  Funcionário
                </button>
              </div>
            ) : null}

            <label>
              <span>Nome completo</span>
              <input value={name} onChange={(event) => setName(event.target.value)} />
            </label>

            {role === "partner" ? (
              <label>
                <span>Participação societária (%)</span>
                <input
                  inputMode="decimal"
                  value={equity}
                  onChange={(event) => setEquity(event.target.value)}
                />
                <small>
                  Ao salvar, a diferença será redistribuída proporcionalmente entre os demais sócios para manter a sociedade em 100%.
                </small>
              </label>
            ) : (
              <>
                <label>
                  <span>Cargo</span>
                  <input value={position} onChange={(event) => setPosition(event.target.value)} />
                </label>
                <div className="row">
                  <label>
                    <span>Salário mensal</span>
                    <input inputMode="decimal" value={salary} onChange={(event) => setSalary(event.target.value)} />
                  </label>
                  <label>
                    <span>Comissão (%)</span>
                    <input inputMode="decimal" value={commission} onChange={(event) => setCommission(event.target.value)} />
                  </label>
                </div>
              </>
            )}

            <footer className="teamEditorActions">
              <button type="button" className="secondary" onClick={() => setEditorOpen(false)}>
                Cancelar
              </button>
              <button type="button" className="primary" onClick={saveMember}>
                <Check /> Salvar cadastro
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </>
  );
}

function BrandManager({
  d,
  set,
  close = () => {},
  notify,
  embedded = false,
}: {
  d: D;
  set: any;
  close?: () => void;
  notify: (message: string) => void;
  embedded?: boolean;
}) {
  const brands = Array.from(
    new Set([
      ...d.brands,
      ...d.products.map((product) => product.brand),
    ].map((brand) => brand.trim()).filter(Boolean)),
  ).sort((a, b) =>
    a.localeCompare(b, "pt-BR", { sensitivity: "base" }),
  );
  const [editing, setEditing] = useState("");
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [addingOpen, setAddingOpen] = useState(false);
  const [newBrand, setNewBrand] = useState("");
  const [productsBrand, setProductsBrand] = useState("");

  const filteredBrands = brands.filter((brand) =>
    smartSearchMatch(query, brand),
  );
  const selectedBrandProducts = productsBrand
    ? d.products
        .filter(
          (product) =>
            product.brand.localeCompare(productsBrand, "pt-BR", {
              sensitivity: "base",
            }) === 0,
        )
        .sort((a, b) =>
          a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }),
        )
    : [];
  const selectedBrandStock = selectedBrandProducts.reduce(
    (sum, product) => sum + Math.max(0, Number(product.stock) || 0),
    0,
  );

  function addNewBrand() {
    const clean = newBrand.trim();
    if (!clean) return;
    const duplicate = brands.some(
      (brand) =>
        brand.localeCompare(clean, "pt-BR", { sensitivity: "base" }) === 0,
    );
    if (duplicate) {
      void showAlert("Esta marca já está cadastrada.");
      return;
    }
    set((state: D) => ({
      ...state,
      brands: [...state.brands, clean],
    }));
    setNewBrand("");
    setAddingOpen(false);
    notify("Nova marca adicionada.");
  }

  function startEdit(brand: string) {
    setEditing(brand);
    setDraft(brand);
  }

  function saveEdit() {
    const nextBrand = draft.trim();
    if (!editing || !nextBrand) return;
    const duplicate = brands.some(
      (brand) =>
        brand !== editing &&
        brand.localeCompare(nextBrand, "pt-BR", { sensitivity: "base" }) === 0,
    );
    if (duplicate) {
      void showAlert("Já existe uma marca cadastrada com este nome.");
      return;
    }
    set((state: D) => ({
      ...state,
      brands: Array.from(
        new Set(
          state.brands.map((brand) =>
            brand === editing ? nextBrand : brand,
          ),
        ),
      ),
      products: state.products.map((product) =>
        product.brand === editing
          ? { ...product, brand: nextBrand }
          : product,
      ),
      purchases: state.purchases.map((purchase) =>
        purchase.type === "Perfume" &&
        purchase.description.startsWith(editing + " ")
          ? {
              ...purchase,
              description:
                nextBrand + purchase.description.slice(editing.length),
            }
          : purchase,
      ),
    }));
    notify("Marca atualizada.");
    setEditing("");
    setDraft("");
  }

  async function removeBrand(brand: string) {
    if (d.products.some((product) => product.brand === brand)) {
      void showAlert(
        "Esta marca ainda está vinculada a perfumes. Edite ou exclua os perfumes dessa marca antes de removê-la.",
      );
      return;
    }
    if (!(await askConfirm(`Excluir a marca “${brand}”?`))) return;
    set((state: D) => ({
      ...state,
      brands: state.brands.filter((item) => item !== brand),
    }));
    notify("Marca excluída.");
  }

  return (
    <div className={embedded ? "brandManagerPage" : "overlay"}>
      <div
        className={
          embedded
            ? "panel brandManagerDialog brandManagerPagePanel"
            : "systemDialog brandManagerDialog"
        }
      >
        <header>
          <div>
            <small>GESTÃO DE CADASTROS</small>
            <h2>Marcas</h2>
          </div>
          {!embedded ? (
            <button type="button" onClick={close} aria-label="Fechar marcas">
              <X />
            </button>
          ) : null}
        </header>

        <p className="brandManagerHint">
          {brands.length} marca(s) cadastrada(s), em ordem alfabética.
        </p>

        <div className="brandManagerToolbar">
          <label className="brandManagerSearch">
            <Search />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Pesquisar marca cadastrada"
              aria-label="Pesquisar marca cadastrada"
            />
          </label>
          <button
            type="button"
            className="primary brandManagerNewButton"
            onClick={() => setAddingOpen(true)}
          >
            <Plus /> Nova marca
          </button>
        </div>

        <div className="brandManagerList">
          {filteredBrands.map((brand) => (
            <div className="brandManagerRow" key={brand}>
              {editing === brand ? (
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  autoFocus
                  aria-label={`Editar marca ${brand}`}
                />
              ) : (
                <b>{brand}</b>
              )}
              <div>
                {editing === brand ? (
                  <>
                    <button
                      type="button"
                      className="iconButton"
                      onClick={saveEdit}
                    >
                      <Check />
                      Salvar
                    </button>
                    <button
                      type="button"
                      className="iconButton"
                      onClick={() => {
                        setEditing("");
                        setDraft("");
                      }}
                    >
                      <X />
                      Cancelar
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="iconButton"
                      onClick={() => startEdit(brand)}
                    >
                      <Pencil />
                      Editar
                    </button>
                    <button
                      type="button"
                      className="iconButton brandProductsButton"
                      onClick={() => setProductsBrand(brand)}
                    >
                      <Box />
                      Perfumes
                    </button>
                    <button
                      type="button"
                      className="iconButton danger"
                      onClick={() => removeBrand(brand)}
                    >
                      <Trash2 />
                      Excluir
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
          {!filteredBrands.length ? (
            <p className="empty">Nenhuma marca encontrada.</p>
          ) : null}
        </div>

        {!embedded ? (
          <footer>
            <button type="button" onClick={close}>
              Fechar
            </button>
          </footer>
        ) : null}
      </div>

      {addingOpen ? (
        <div className="overlay nestedOverlay">
          <div className="systemDialog brandCreateDialog">
            <header>
              <div>
                <small>NOVA MARCA</small>
                <h2>Adicionar marca</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAddingOpen(false);
                  setNewBrand("");
                }}
                aria-label="Fechar cadastro de marca"
              >
                <X />
              </button>
            </header>
            <label>
              <span>Nome da marca</span>
              <input
                value={newBrand}
                onChange={(event) => setNewBrand(event.target.value)}
                placeholder="Digite o nome da nova marca"
                autoFocus
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addNewBrand();
                  }
                }}
              />
            </label>
            <footer>
              <button
                type="button"
                onClick={() => {
                  setAddingOpen(false);
                  setNewBrand("");
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="primary"
                onClick={addNewBrand}
                disabled={!newBrand.trim()}
              >
                Adicionar marca
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {productsBrand ? (
        <div className="overlay nestedOverlay">
          <div className="systemDialog brandProductsDialog">
            <header>
              <div>
                <small>PERFUMES DA MARCA</small>
                <h2>{productsBrand}</h2>
              </div>
              <button
                type="button"
                onClick={() => setProductsBrand("")}
                aria-label="Fechar perfumes da marca"
              >
                <X />
              </button>
            </header>

            <div className="brandProductsSummary">
              <div>
                <span>Perfumes registrados</span>
                <b>{selectedBrandProducts.length}</b>
              </div>
              <div>
                <span>ML em estoque</span>
                <b>{selectedBrandStock.toLocaleString("pt-BR")} ml</b>
              </div>
            </div>

            <div className="brandProductsList">
              {selectedBrandProducts.map((product) => (
                <div key={product.id}>
                  <span>
                    <b>{product.name}</b>
                    <small>
                      {product.category} · {product.gender || "Unissex"}
                    </small>
                  </span>
                  <strong>
                    {Math.max(0, product.stock).toLocaleString("pt-BR", {
                      maximumFractionDigits: 2,
                    })} ml
                  </strong>
                </div>
              ))}
              {!selectedBrandProducts.length ? (
                <p className="empty">
                  Nenhum perfume registrado para esta marca.
                </p>
              ) : null}
            </div>

            <footer>
              <button type="button" onClick={() => setProductsBrand("")}>
                Fechar
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Menu Estoque › Catálogo: prévia do catálogo público, com edição de cores e imagens. */
function CatalogMirrorPanel({ d, set }: { d: D; set: any }) {
  return (
    <div className="catalogMirrorPage">
      <section className="stockCatalogMirror">
      <div className="stockCatalogMirrorHead">
        <div>
          <small>ESPELHO DO CATÁLOGO</small>
          <h3>Prévia do catálogo público</h3>
          <p>Confira como os perfumes e os ml disponíveis aparecem para o cliente.</p>
        </div>
        <div className="stockCatalogMirrorActions">
          <button
            type="button"
            className="secondary"
            onClick={() => window.dispatchEvent(new CustomEvent("daf:catalog-edit"))}
          >
            <Palette /> Editar catálogo
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => window.dispatchEvent(new CustomEvent("daf:catalog-images"))}
          >
            <ImageIcon /> Imagens
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() =>
              window.open(
                import.meta.env.VITE_PUBLIC_CATALOG_URL || "https://www.dafsplits.com.br",
                "_blank",
                "noopener,noreferrer",
              )
            }
          >
            <PackageOpen /> Abrir catálogo público
          </button>
        </div>
      </div>
      <div className="stockCatalogMirrorViewport">
        <CatalogAdminPreview
          products={d.products}
          settings={d.catalogSettings}
          onSettingsChange={(catalogSettings) =>
            set((current: D) => ({
              ...current,
              catalogSettings: catalogSettingsForPersistence(catalogSettings),
            }))
          }
        />
      </div>
    </section>
    </div>
  );
}

function Stock({
  d,
  mode,
  add,
  addProduct,
  editSupply,
  edit,
  set,
  notify,
  pendingPerfumeCount,
  openPendingPerfumes,
}: {
  d: D;
  mode: "perfumes" | "supplies";
  add: () => void;
  addProduct: () => void;
  editSupply: (id: number) => void;
  edit: (id: number) => void;
  set: any;
  notify: (s: string) => void;
  pendingPerfumeCount: number;
  openPendingPerfumes: () => void;
}) {
  const [apcOnly, setApcOnly] = useState(false),
    [category, setCategory] = useState("Todos"),
    [brand, setBrand] = useState("Todas"),
    [query, setQuery] = useState(""),
    [productHistoryPickerOpen, setProductHistoryPickerOpen] = useState(false),
    [productHistoryId, setProductHistoryId] = useState<number | null>(null),
    [productHistoryBottle, setProductHistoryBottle] = useState<number | null>(
      null,
    );
  const view = mode === "supplies" ? "supplies" : apcOnly ? "apc" : "perfumes";
  const brands = Array.from(new Set(d.products.map((p) => p.brand))).sort(
    (a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }),
  );
  const perfumeInventoryValue = d.products.reduce(
    (total, product) => total + Math.max(0, product.stock) * product.cost,
    0,
  );
  const historyProduct = productHistoryId
    ? d.products.find((product) => product.id === productHistoryId)
    : undefined;
  const selectedBottleNumber =
    productHistoryBottle || historyProduct?.bottleNumber || 1;

  useEffect(() => {
    if (!historyProduct) {
      setProductHistoryBottle(null);
      return;
    }
    setProductHistoryBottle(historyProduct.bottleNumber || 1);
  }, [productHistoryId, historyProduct?.bottleNumber]);

  const productHistoryRows = historyProduct
    ? d.sales
        .filter(
          (sale) =>
            sale.status !== "cancelled" &&
            !isHistoricalSale(sale) &&
            sale.items.some((item) => item.productId === historyProduct.id),
        )
        .map((sale) => {
          const matchingItems = sale.items.filter(
            (item) =>
              item.productId === historyProduct.id &&
              (item.bottleNumber || 1) === selectedBottleNumber,
          );
          return {
            sale,
            ml: matchingItems.reduce((sum, item) => sum + item.ml, 0),
            hasApc: matchingItems.some((item) => item.isApc),
            bottleNumbers: Array.from(
              new Set(
                matchingItems.map((item) => item.bottleNumber || 1),
              ),
            ).sort((a, b) => a - b),
          };
        })
        .filter((row) => row.ml > 0)
        .sort(
          (a, b) =>
            b.sale.date.localeCompare(a.sale.date) || b.sale.id - a.sale.id,
        )
    : [];
  const knownHistorySoldMl = productHistoryRows.reduce(
    (sum, row) => sum + row.ml,
    0,
  );
  const selectedBottleEntry = historyProduct?.bottleHistory?.find(
    (entry) => entry.number === selectedBottleNumber,
  );
  const currentBottleNumber = historyProduct?.bottleNumber || 1;
  const isClosedBottle =
    Boolean(historyProduct) && selectedBottleNumber !== currentBottleNumber;
  const historyRemainingMl = historyProduct
    ? isClosedBottle
      ? 0
      : Math.max(0, historyProduct.stock)
    : 0;
  const historyRegisteredMl =
    Number(selectedBottleEntry?.ml) ||
    historyRemainingMl + knownHistorySoldMl;
  const historySoldMl =
    isClosedBottle && historyRegisteredMl > 0
      ? historyRegisteredMl
      : knownHistorySoldMl;
  const formatMl = (value: number) =>
    `${value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ml`;
  const formatCopyMl = (value: number) =>
    `${value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}ml`;

  async function copyProductOrders() {
    if (!historyProduct) return;
    const orderedRows = [...productHistoryRows].sort(
      (a, b) =>
        a.sale.date.localeCompare(b.sale.date) || a.sale.id - b.sale.id,
    );
    const lines = orderedRows.map(
      ({ sale, ml, hasApc }) =>
        `${hasApc ? "APC " : ""}${formatCopyMl(ml)} — ${saleCustomer(sale, d)}`,
    );
    lines.push(
      `📊 ESTOQUE: ${formatCopyMl(historyRemainingMl)} disponíveis`,
    );
    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    notify(
      `Pedidos do frasco nº ${selectedBottleNumber} copiados.`,
    );
  }

  const filtered = d.products
    .filter(
      (p) =>
        p.stock > 0 &&
        (!apcOnly || p.apc > 0) &&
        (category === "Todos" || p.category === category) &&
        (brand === "Todas" || p.brand === brand) &&
        smartSearchMatch(query, p.brand, p.name, p.category, p.gender),
    )
    .sort((a, b) =>
      `${a.brand} ${a.name}`.localeCompare(`${b.brand} ${b.name}`, "pt-BR", {
        sensitivity: "base",
      }),
    );
  async function removeProduct(id: number) {
    if (!(await askConfirm("Excluir este perfume do estoque?"))) return;
    set((x: D) => ({ ...x, products: x.products.filter((p) => p.id !== id) }));
    notify("Perfume excluído do estoque.");
  }
  async function removeSupply(id: number) {
    if (!(await askConfirm("Excluir este suprimento do estoque?"))) return;
    set((x: D) => ({ ...x, supplies: x.supplies.filter((s) => s.id !== id) }));
    notify("Suprimento excluído do estoque.");
  }
  return (
    <>
      <div className="stockHead">
        <div>
          <h2>{mode === "supplies" ? "Insumos" : "Perfumes"}</h2>
          <p>
            {mode === "supplies"
              ? "Controle de suprimentos e materiais utilizados nos pedidos."
              : "Controle de perfumes, volume disponível e APC."}
          </p>
        </div>
        <div className="stockHeadActions">
          {view !== "supplies" ? (
            <button
              type="button"
              className="secondary stockPendingAction"
              onClick={openPendingPerfumes}
            >
              <PackageOpen />
              Perfumes pendentes
              {pendingPerfumeCount ? (
                <span className="pendingPerfumesCount">
                  {pendingPerfumeCount}
                </span>
              ) : null}
            </button>
          ) : null}
          <button
            className="primary stockAction"
            onClick={view !== "supplies" ? addProduct : add}
          >
            <Plus />
            {view !== "supplies" ? "Novo perfume" : "Novo suprimento/insumo"}
          </button>
        </div>
      </div>

      {view !== "supplies" ? (
        <>
          <div className="stockSummaryRow">
            <Cards
              v={[
                [String(d.products.filter((product) => product.stock > 0).length), "Perfumes disponíveis"],
                [
                  d.products.reduce((n, p) => n + p.stock, 0) + " ml",
                  "Volume disponível",
                ],
                [brl(perfumeInventoryValue), "Valor em estoque"],
              ]}
            />
            <button
              type="button"
              className="productSalesHistoryButton"
              onClick={() => setProductHistoryPickerOpen(true)}
            >
              <ReceiptText />
              <span>
                <b>Histórico por perfume</b>
                <small>Clientes, ml vendidos e datas</small>
              </span>
            </button>
          </div>
          <div className="stockFilters">
            <label>
              <Search />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar perfume ou marca"
              />
            </label>
            <SysSelect
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Filtrar por categoria"
            >
              <option value="Todos">Categoria</option>
              <option value="Árabe">Árabe</option>
              <option value="Nicho">Nicho</option>
              <option value="Designer">Designer</option>
            </SysSelect>
            <SysSelect
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              aria-label="Filtrar por marca"
            >
              <option value="Todas">Marca</option>
              {brands.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </SysSelect>
            <button
              type="button"
              className={"stockApcFilter" + (apcOnly ? " active" : "")}
              onClick={() => setApcOnly((current) => !current)}
              aria-pressed={apcOnly}
            >
              <Check />
              {apcOnly ? "Somente APC" : "Filtrar APC"}
            </button>
          </div>
          <div className="panel table productStockTablePanel">
            <table className="productStockTable">
              <thead>
                <tr>
                  <th>Produto</th>
                  <th>Categoria</th>
                  <th>Preço do custo do ml</th>
                  <th>Mls disponíveis</th>
                  <th>Frasco atual</th>
                  <th>APC</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id}>
                    <td className="productStockName">
                      <strong>{p.brand} {p.name}</strong>
                      <small>{p.gender || "Unissex"}</small>
                    </td>
                    <td>{p.category}</td>
                    <td>{brl(p.cost)}</td>
                    <td>
                      <strong>{formatMl(Math.max(0, p.stock))}</strong>
                      <CrmReservedNote product={p} />
                    </td>
                    <td>Frasco nº {p.bottleNumber || 1}</td>
                    <td>
                      <span className={p.apc ? "apcAvailable" : "apcUnavailable"}>
                        {p.apc ? "Disponível" : "Indisponível"}
                      </span>
                    </td>
                    <td>
                      <div className="tableActions productStockActions rowActions">
                        <button className="iconButton" onClick={() => edit(p.id)}>
                          <Pencil />
                          Editar
                        </button>
                        <button
                          className="iconButton productCardHistoryButton"
                          onClick={() => setProductHistoryId(p.id)}
                        >
                          <ReceiptText />
                          Histórico
                        </button>
                        <button
                          className="iconButton danger"
                          onClick={() => removeProduct(p.id)}
                        >
                          <Trash2 />
                          Excluir
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length ? (
              <p className="empty productStockEmpty">
                Nenhum perfume encontrado com os filtros selecionados.
              </p>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <div className="panel table productStockTablePanel supplyStockTablePanel">
            <table className="productStockTable supplyStockTable">
              <thead>
                <tr>
                  <th>Insumo</th>
                  <th>Estoque</th>
                  <th>Custo por unidade</th>
                  <th>Custo na venda</th>
                  <th>Próximo lote</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {[...d.supplies]
                  .sort((a, b) =>
                    a.name.localeCompare(b.name, "pt-BR", {
                      sensitivity: "base",
                    }),
                  )
                  .map((s) => (
                    <tr key={s.id}>
                      <td className="productStockName">
                        <strong>{s.name}</strong>
                        <small>{supplyDisplayUnit(s)}</small>
                      </td>
                      <td>
                        <strong>
                          {formatSupplyQty(supplyOnHand(s))} {s.unit}
                        </strong>
                        {supplyPendingQty(s) > 0 ? (
                          <small className="supplyLotDetail">
                            lote atual: {formatSupplyQty(Math.max(0, s.stock))}
                          </small>
                        ) : null}
                      </td>
                      <td>{s.cost ? brl(s.cost) : "—"}</td>
                      <td>{s.attachCost ? "Sim" : "Não"}</td>
                      <td>
                        {(s.pendingLots || []).length ? (
                          <span className="supplyNextLot">
                            {(s.pendingLots || [])
                              .reduce((sum, lot) => sum + lot.qty, 0)
                              .toLocaleString("pt-BR", {
                                maximumFractionDigits: 2,
                              })}{" "}
                            {s.unit}
                            {s.pendingLots?.[0]
                              ? ` · ${brl(s.pendingLots[0].cost)}/un.`
                              : ""}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <div className="tableActions productStockActions rowActions">
                          <button
                            className="iconButton"
                            onClick={() => editSupply(s.id)}
                          >
                            <Pencil />
                            Editar
                          </button>
                          <button
                            className="iconButton danger"
                            onClick={() => removeSupply(s.id)}
                          >
                            <Trash2 />
                            Excluir
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!d.supplies.length ? (
              <p className="empty productStockEmpty">
                Nenhum insumo cadastrado.
              </p>
            ) : null}
          </div>
        </>
      )}
      {productHistoryPickerOpen ? (
        <div className="overlay">
          <div className="systemDialog productHistoryPickerDialog">
            <header>
              <div>
                <small>HISTÓRICO DE VENDAS</small>
                <h2>Selecionar perfume</h2>
              </div>
              <button
                type="button"
                onClick={() => setProductHistoryPickerOpen(false)}
                aria-label="Fechar seleção de perfume"
              >
                <X />
              </button>
            </header>
            <label>
              <span>Perfume</span>
              <SysSelect
                defaultValue=""
                onChange={(event) => {
                  const id = Number(event.target.value);
                  if (!id) return;
                  setProductHistoryPickerOpen(false);
                  setProductHistoryId(id);
                }}
              >
                <option value="" disabled>
                  Selecione...
                </option>
                {[...d.products]
                  .sort((a, b) =>
                    `${a.brand} ${a.name}`.localeCompare(
                      `${b.brand} ${b.name}`,
                      "pt-BR",
                      { sensitivity: "base" },
                    ),
                  )
                  .map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.brand} {product.name}
                    </option>
                  ))}
              </SysSelect>
            </label>
          </div>
        </div>
      ) : null}
      {historyProduct ? (
        <div className="overlay productHistoryOverlay">
          <div className="systemDialog productSalesHistoryDialog">
            <header>
              <div>
                <small>HISTÓRICO DO PERFUME</small>
                <h2>{historyProduct.brand} {historyProduct.name}</h2>
              </div>
              <button
                type="button"
                onClick={() => setProductHistoryId(null)}
                aria-label="Fechar histórico do perfume"
              >
                <X />
              </button>
            </header>

            <div className="productBottleOverview">
              <div>
                <span>Identificação atual</span>
                <b>Frasco nº {historyProduct.bottleNumber || 1}</b>
              </div>
              <div>
                <span>Frascos registrados</span>
                <b>{historyProduct.bottleHistory?.length || historyProduct.bottleNumber || 1}</b>
              </div>
              <div className="productBottleSequence">
                {(historyProduct.bottleHistory || []).map((entry) => (
                  <button
                    type="button"
                    key={entry.number}
                    onClick={() => setProductHistoryBottle(entry.number)}
                    className={[
                      entry.number === (historyProduct.bottleNumber || 1)
                        ? "current"
                        : "",
                      entry.number === selectedBottleNumber ? "selected" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    aria-pressed={entry.number === selectedBottleNumber}
                  >
                    Frasco nº {entry.number}
                    {entry.assumedSold ? (
                      <small>Vendido integralmente</small>
                    ) : entry.date ? (
                      <small>{dateBR(entry.date)}</small>
                    ) : null}
                  </button>
                ))}
              </div>
            </div>

            <div className="productHistoryStats">
              <div>
                <span>ML cadastrados · Frasco nº {selectedBottleNumber}</span>
                <b>{formatMl(historyRegisteredMl)}</b>
              </div>
              <div>
                <span>ML vendidos</span>
                <b>{formatMl(historySoldMl)}</b>
              </div>
              <div>
                <span>ML restantes · Frasco nº {selectedBottleNumber}</span>
                <b>{formatMl(historyRemainingMl)}</b>
              </div>
            </div>

            <div className="productHistoryTableWrap">
              <table className="productHistoryTable">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>ML vendidos</th>
                    <th>Frasco</th>
                    <th>Data</th>
                    <th>Pedido</th>
                  </tr>
                </thead>
                <tbody>
                  {productHistoryRows.map(({ sale, ml, hasApc, bottleNumbers }) => (
                    <tr key={sale.id}>
                      <td>{saleCustomer(sale, d)}</td>
                      <td>
                        {formatMl(ml)}
                        {hasApc ? <small>APC</small> : null}
                      </td>
                      <td>
                        {bottleNumbers.length
                          ? bottleNumbers.map((number) => `Frasco nº ${number}`).join(", ")
                          : "Anterior ao controle"}
                      </td>
                      <td>{dateBR(sale.date)}</td>
                      <td>#{orderNo(sale.id)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!productHistoryRows.length ? (
                <p className="empty">
                  {selectedBottleEntry?.assumedSold
                    ? "Este frasco foi registrado como vendido integralmente antes do controle detalhado de pedidos."
                    : "Nenhuma venda registrada para este perfume neste frasco."}
                </p>
              ) : null}
            </div>

            <footer className="productHistoryFooter">
              <button
                type="button"
                onClick={() => {
                  setProductHistoryId(null);
                  setProductHistoryPickerOpen(true);
                }}
              >
                Trocar perfume
              </button>
              <button
                type="button"
                className="productHistoryCopyButton"
                onClick={copyProductOrders}
              >
                <Copy />
                Copiar pedidos
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => setProductHistoryId(null)}
              >
                Fechar
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </>
  );
}

function Purchases({
  d,
  set,
  edit,
  notify,
}: {
  edit: (id: number) => void;
  d: D;
  set: any;
  notify: (s: string) => void;
}) {
  const [supplierFilter, setSupplierFilter] = useState("Todos");
  const [purchaseQuery, setPurchaseQuery] = useState("");
  const [month, setMonth] = useState(today().slice(0, 7));
  const [showFilters, setShowFilters] = useState(false);
  const monthLabel = formatMonthLabel(month);
  function shiftMonth(delta: number) {
    const base = new Date(`${month}-01T12:00:00`);
    base.setMonth(base.getMonth() + delta);
    setMonth(
      `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}`,
    );
  }
  const monthly = d.purchases.filter((purchase) =>
    purchase.date.startsWith(month),
  );
  const spent = monthly.reduce(
    (sum, purchase) => sum + purchase.total,
    0,
  );
  const suppliers = Array.from(
    new Set(d.purchases.map((purchase) => purchase.supplier).filter(Boolean)),
  ).sort((a, b) =>
    a.localeCompare(b, "pt-BR", { sensitivity: "base" }),
  );
  const filteredPurchases = d.purchases
    .filter((purchase) => {
      const matchesSupplier =
        supplierFilter === "Todos" || purchase.supplier === supplierFilter;
      return (
        purchase.date.startsWith(month) &&
        matchesSupplier &&
        smartSearchMatch(
          purchaseQuery,
          purchase.date,
          purchase.supplier,
          purchase.type,
          purchase.description,
        )
      );
    })
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.id - a.id,
    );
  async function remove(id: number) {
    const purchase = d.purchases.find((item) => item.id === id);
    const confirmation =
      purchase?.type === "Perfume" && purchase.arrivalStatus === "pending"
        ? "Excluir este perfume pendente? Ele ainda não alterou o estoque."
        : "Excluir este registro de compra? O estoque já lançado não será alterado.";
    if (!(await askConfirm(confirmation))) return;
    set((x: D) => ({
      ...x,
      purchases: x.purchases.filter((p) => p.id !== id),
      supplies: x.supplies.map((supply) => ({
        ...supply,
        pendingLots: (supply.pendingLots || []).filter(
          (lot) => lot.purchaseId !== id,
        ),
      })),
    }));
    notify("Registro de compra excluído.");
  }
  return (
    <>
      <Cards
        v={[
          [brl(spent), "Gasto em compras no mês"],
          [String(monthly.length), "Compras no mês"],
        ]}
      />
      <div className="panel table purchaseTablePanel">
        <h2>Histórico de compras</h2>
        <div className="salesToolbar purchaseMonthToolbar">
          <label className="salesSearch">
            <Search />
            <input
              value={purchaseQuery}
              onChange={(event) => setPurchaseQuery(event.target.value)}
              placeholder="Pesquisar compra, item ou fornecedor"
              aria-label="Pesquisar no histórico de compras"
            />
          </label>
          <div className="monthPicker" aria-label="Mês das compras">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Mês anterior"
            >
              <ChevronLeft />
            </button>
            <b>{monthLabel}</b>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Próximo mês"
            >
              <ChevronRight />
            </button>
          </div>
          <button
            type="button"
            className="filterButton"
            onClick={() => setShowFilters((visible) => !visible)}
          >
            <SlidersHorizontal /> Filtrar
          </button>
        </div>

        {showFilters ? (
          <div className="purchaseMonthFilters">
            <label>
              <span>Fornecedor</span>
              <SysSelect
                value={supplierFilter}
                onChange={(event) => setSupplierFilter(event.target.value)}
                aria-label="Filtrar compras por fornecedor"
              >
                <option>Todos</option>
                {suppliers.map((supplier) => (
                  <option key={supplier}>{supplier}</option>
                ))}
              </SysSelect>
            </label>
            <button
              type="button"
              onClick={() => setSupplierFilter("Todos")}
            >
              Limpar filtro
            </button>
          </div>
        ) : null}

        <div className="recordsTableScroll">
        <table>
          <thead>
            <tr>
              <th>Data</th>
              <th>Fornecedor</th>
              <th>Tipo</th>
              <th>Descrição</th>
              <th>Status</th>
              <th>Quantidade</th>
              <th>Total</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {filteredPurchases.map((p) => (
              <tr key={p.id}>
                <td>{dateBR(p.date)}</td>
                <td>{p.supplier}</td>
                <td>{p.type}</td>
                <td>{p.description}</td>
                <td>
                  {p.type === "Perfume" ? (
                    <span
                      className={
                        "purchaseArrivalBadge " +
                        (p.arrivalStatus === "pending" ? "pending" : "received")
                      }
                    >
                      {p.arrivalStatus === "pending" ? "Pendente" : "Recebido"}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {p.qty}
                  {p.mlPerBottle ? ` × ${p.mlPerBottle} ml` : ""}
                </td>
                <td>{brl(p.total)}</td>
                <td>
                  <div className="tableActions rowActions">
                    <button className="iconButton" onClick={() => edit(p.id)}>
                      <Pencil />
                      Editar
                    </button>
                    <button
                      className="iconButton danger"
                      onClick={() => remove(p.id)}
                    >
                      <Trash2 />
                      Excluir
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!filteredPurchases.length ? (
          <p className="empty">
            Nenhuma compra encontrada para o mês selecionado.
          </p>
        ) : null}
        </div>
      </div>
    </>
  );
}
function Clients({
  d,
  history,
  edit,
  set,
  notify,
}: {
  d: D;
  history: (n: number) => void;
  edit: (n: number) => void;
  set: any;
  notify: (s: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [rankingOpen, setRankingOpen] = useState(false);
  const [groupFilterOpen, setGroupFilterOpen] = useState(false);
  const [groupFilter, setGroupFilter] = useState<"" | "Grupo 1" | "Grupo 2" | "Grupo 3">("");
  const groupClients = d.clients.filter(
    (client) => !groupFilter || client.leadSource === groupFilter,
  );
  const clients = groupClients.filter((client) =>
    smartSearchMatch(
      query,
      client.name,
      client.cpf,
      client.phone,
      client.city,
      client.state,
    ),
  );
  const clientCountLabel = groupFilter
    ? `Clientes no ${groupFilter}`
    : "Clientes cadastrados";

  // Pedidos, total gasto e última compra de cada cliente (vendas válidas).
  const clientStats = useMemo(() => {
    const stats = new Map<number, { orders: number; spent: number; last: string }>();
    for (const sale of d.sales) {
      if (sale.status === "cancelled" || isNoCost(sale)) continue;
      const current = stats.get(sale.clientId) || { orders: 0, spent: 0, last: "" };
      current.orders += 1;
      current.spent += Math.max(0, Number(sale.total || 0));
      if (sale.date > current.last) current.last = sale.date;
      stats.set(sale.clientId, current);
    }
    return stats;
  }, [d.sales]);
  const clientSort = useTableSort<"name" | "source" | "orders" | "spent" | "last">("name");
  const sortedClients = clients
    .map((client) => ({
      client,
      ...(clientStats.get(client.id) || { orders: 0, spent: 0, last: "" }),
    }))
    .sort((a, b) => {
      const { key, direction } = clientSort.sort;
      const value = (item: typeof a) =>
        key === "name"
          ? item.client.name.trim()
          : key === "source"
            ? item.client.leadSource || "~"
            : key === "orders"
              ? item.orders
              : key === "spent"
                ? item.spent
                : item.last || "0000";
      return (
        compareValues(value(a), value(b), direction) ||
        a.client.name.trim().localeCompare(b.client.name.trim(), "pt-BR")
      );
    });

  const clientRanking = d.clients
    .map((client) => {
      const sales = d.sales.filter(
        (sale) =>
          sale.clientId === client.id &&
          sale.status !== "cancelled" &&
          !isNoCost(sale),
      );
      const spent = sales.reduce(
        (sum, sale) => sum + Math.max(0, Number(sale.total || 0)),
        0,
      );
      const orders = sales.length;
      return {
        client,
        spent,
        orders,
        ticket: orders ? spent / orders : 0,
      };
    })
    .filter((item) => item.spent > 0 || item.orders > 0)
    .sort(
      (a, b) =>
        b.spent - a.spent ||
        b.orders - a.orders ||
        b.ticket - a.ticket ||
        a.client.name.localeCompare(b.client.name, "pt-BR"),
    );

  async function remove(id: number) {
    if (d.sales.some((s) => s.clientId === id)) {
      void showAlert(
        "Este cliente possui vendas registradas e não pode ser excluído.",
      );
      return;
    }
    if (!(await askConfirm("Excluir este cliente?"))) return;
    set((x: D) => ({ ...x, clients: x.clients.filter((c) => c.id !== id) }));
    notify("Cliente excluído.");
  }
  return (
    <>
      <div className="clientsTopRow">
        <Cards v={[[String(groupClients.length), clientCountLabel]]} />
        <button
          type="button"
          className="clientRankingButton"
          onClick={() => setRankingOpen(true)}
        >
          <BarChart3 />
          Ranking dos clientes
        </button>
      </div>

      <div className="clientsToolbar">
        <label className="clientSearch">
          <Search />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Pesquisar por nome, CPF, telefone ou cidade"
            aria-label="Pesquisar cliente por nome, CPF, telefone ou cidade"
          />
        </label>

        <div className="clientGroupFilter">
          <button
            type="button"
            className={groupFilter ? "active" : ""}
            onClick={() => setGroupFilterOpen((open) => !open)}
          >
            <SlidersHorizontal />
            {groupFilter ? groupFilter : "Filtrar por grupo"}
          </button>

          {groupFilterOpen ? (
            <div className="clientGroupFilterPopover">
              <strong>Filtrar por grupo</strong>
              {(["Grupo 1", "Grupo 2", "Grupo 3"] as const).map((group) => (
                <button
                  type="button"
                  key={group}
                  className={groupFilter === group ? "selected" : ""}
                  onClick={() => {
                    setGroupFilter(group);
                    setGroupFilterOpen(false);
                  }}
                >
                  {group}
                </button>
              ))}
              <button
                type="button"
                className="clear"
                onClick={() => {
                  setGroupFilter("");
                  setGroupFilterOpen(false);
                }}
              >
                Mostrar todos
              </button>
            </div>
          ) : null}
        </div>
      </div>
      <div className="panel table directoryTablePanel">
        <div className="directoryTableScroll">
          <table className="directoryTable clientsTable">
            <thead>
              <tr>
                <SortableHeader label="Cliente" sortKey="name" sort={clientSort.sort} onSort={clientSort.toggle} />
                <th>Telefone</th>
                <SortableHeader label="Grupo" sortKey="source" sort={clientSort.sort} onSort={clientSort.toggle} />
                <SortableHeader label="Pedidos" sortKey="orders" sort={clientSort.sort} onSort={clientSort.toggle} firstDirection="desc" align="right" />
                <SortableHeader label="Total gasto" sortKey="spent" sort={clientSort.sort} onSort={clientSort.toggle} firstDirection="desc" align="right" />
                <SortableHeader label="Última compra" sortKey="last" sort={clientSort.sort} onSort={clientSort.toggle} firstDirection="desc" />
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {sortedClients.map(({ client: c, orders, spent, last }) => (
                <tr key={c.id}>
                  <td>
                    <div className="directoryName">
                      <i aria-hidden="true">{nameInitials(c.name)}</i>
                      <div>
                        <b>{c.name}</b>
                        <small>
                          {[c.city, c.state].filter(Boolean).join(" / ") ||
                            (c.cep ? `CEP ${c.cep}` : "Endereço não informado")}
                        </small>
                      </div>
                    </div>
                  </td>
                  <td className="noWrap">
                    {c.phone && c.phone !== "n/a" ? c.phone : <span className="mutedText">Sem telefone</span>}
                  </td>
                  <td>
                    <span className={"leadSourceBadge " + (c.leadSource ? "filled" : "empty")}>
                      {c.leadSource || "Não definido"}
                    </span>
                  </td>
                  <td className="alignRight">{orders}</td>
                  <td className="alignRight">{spent ? brl(spent) : "—"}</td>
                  <td>{last ? dateBR(last) : <span className="mutedText">—</span>}</td>
                  <td>
                    <div className="tableActions rowActions">
                      <button className="iconButton" onClick={() => history(c.id)}>
                        <ReceiptText />
                        Histórico
                      </button>
                      <button className="iconButton iconOnly" onClick={() => edit(c.id)} aria-label={`Editar ${c.name}`} title="Editar">
                        <Pencil />
                      </button>
                      <button className="iconButton danger iconOnly" onClick={() => remove(c.id)} aria-label={`Excluir ${c.name}`} title="Excluir">
                        <Trash2 />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!sortedClients.length ? (
            <p className="empty">Nenhum cliente encontrado. Ajuste a busca ou o filtro de grupo.</p>
          ) : null}
        </div>
      </div>

      {rankingOpen ? (
        <div className="overlay">
          <div className="systemDialog clientRankingDialog">
            <header>
              <div>
                <small>RELACIONAMENTO COM CLIENTES</small>
                <h2>Ranking dos clientes</h2>
                <p>
                  Ordenado principalmente pelo valor total gasto. Número de pedidos é
                  usado como desempate.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRankingOpen(false)}
                aria-label="Fechar ranking dos clientes"
              >
                <X />
              </button>
            </header>

            <div className="clientRankingList">
              {clientRanking.map((item, index) => (
                <div key={item.client.id}>
                  <span className="clientRankingPosition">{index + 1}º</span>
                  <div>
                    <strong>{item.client.name}</strong>
                    <small>
                      {item.orders} pedido{item.orders === 1 ? "" : "s"} · ticket médio{" "}
                      {brl(item.ticket)}
                    </small>
                  </div>
                  <b>{brl(item.spent)}</b>
                </div>
              ))}
              {!clientRanking.length ? (
                <p className="empty">Ainda não há compras suficientes para montar o ranking.</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
function Suppliers({
  d,
  history,
  edit,
  set,
  notify,
}: {
  d: D;
  history: (name: string) => void;
  edit: (index: number) => void;
  set: any;
  notify: (message: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [rankingOpen, setRankingOpen] = useState(false);

  const supplierRanking = d.suppliers
    .map((name) => {
      const purchases = d.purchases.filter(
        (purchase) => purchase.supplier === name,
      );
      const spent = purchases.reduce(
        (sum, purchase) => sum + Math.max(0, Number(purchase.total || 0)),
        0,
      );
      return {
        name,
        spent,
        purchases: purchases.length,
      };
    })
    .filter((item) => item.spent > 0 || item.purchases > 0)
    .sort(
      (a, b) =>
        b.spent - a.spent ||
        b.purchases - a.purchases ||
        a.name.localeCompare(b.name, "pt-BR"),
    );

  const suppliers = d.suppliers
    .map((name, index) => ({ name, index }))
    .filter(({ name }) => smartSearchMatch(query, name));
  const supplierSort = useTableSort<"name" | "type" | "purchases" | "spent" | "last">("name");
  const sortedSuppliers = suppliers
    .map(({ name, index }) => {
      const purchases = d.purchases.filter((purchase) => purchase.supplier === name);
      return {
        name,
        index,
        type: d.supplierTypes?.[name] || "",
        purchases: purchases.length,
        spent: purchases.reduce((sum, purchase) => sum + Math.max(0, Number(purchase.total || 0)), 0),
        last: purchases.reduce((latest, purchase) => (purchase.date > latest ? purchase.date : latest), ""),
      };
    })
    .sort((a, b) => {
      const { key, direction } = supplierSort.sort;
      const value = (item: typeof a) =>
        key === "name"
          ? item.name.trim()
          : key === "type"
            ? item.type || "~"
            : key === "purchases"
              ? item.purchases
              : key === "spent"
                ? item.spent
                : item.last || "0000";
      return compareValues(value(a), value(b), direction) || a.name.localeCompare(b.name, "pt-BR");
    });
  async function remove(index: number, name: string) {
    if (d.purchases.some((purchase) => purchase.supplier === name)) {
      void showAlert(
        "Este fornecedor possui compras registradas e não pode ser excluído.",
      );
      return;
    }
    if (!(await askConfirm("Excluir este fornecedor?"))) return;
    set((state: D) => ({
      ...state,
      suppliers: state.suppliers.filter((_, current) => current !== index),
      supplierTypes: Object.fromEntries(
        Object.entries(state.supplierTypes || {}).filter(
          ([supplierName]) => supplierName !== name,
        ),
      ) as Record<string, SupplierType>,
      supplierDates: Object.fromEntries(
        Object.entries(state.supplierDates || {}).filter(
          ([supplierName]) => supplierName !== name,
        ),
      ) as Record<string, string>,
    }));
    notify("Fornecedor excluído.");
  }
  return (
    <>
      <div className="suppliersTopRow">
        <Cards v={[[String(d.suppliers.length), "Fornecedores cadastrados"]]} />
        <button
          type="button"
          className="supplierRankingButton"
          onClick={() => setRankingOpen(true)}
        >
          <BarChart3 />
          Ranking dos fornecedores
        </button>
      </div>
      <div className="clientSearch">
        <Search />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Pesquisar fornecedor pelo nome"
          aria-label="Pesquisar fornecedor pelo nome"
        />
      </div>
      <div className="panel table directoryTablePanel">
        <div className="directoryTableScroll">
          <table className="directoryTable suppliersTable">
            <thead>
              <tr>
                <SortableHeader label="Fornecedor" sortKey="name" sort={supplierSort.sort} onSort={supplierSort.toggle} />
                <SortableHeader label="Tipo" sortKey="type" sort={supplierSort.sort} onSort={supplierSort.toggle} />
                <SortableHeader label="Compras" sortKey="purchases" sort={supplierSort.sort} onSort={supplierSort.toggle} firstDirection="desc" align="right" />
                <SortableHeader label="Total comprado" sortKey="spent" sort={supplierSort.sort} onSort={supplierSort.toggle} firstDirection="desc" align="right" />
                <SortableHeader label="Última compra" sortKey="last" sort={supplierSort.sort} onSort={supplierSort.toggle} firstDirection="desc" />
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {sortedSuppliers.map(({ name, index, type, purchases, spent, last }) => (
                <tr key={`${name}-${index}`}>
                  <td>
                    <div className="directoryName">
                      <i aria-hidden="true">{nameInitials(name)}</i>
                      <div>
                        <b>{name}</b>
                      </div>
                    </div>
                  </td>
                  <td>{type || <span className="mutedText">Não definido</span>}</td>
                  <td className="alignRight">{purchases}</td>
                  <td className="alignRight">{spent ? brl(spent) : "—"}</td>
                  <td>{last ? dateBR(last) : <span className="mutedText">—</span>}</td>
                  <td>
                    <div className="tableActions rowActions">
                      <button className="iconButton" onClick={() => history(name)}>
                        <ReceiptText />
                        Histórico
                      </button>
                      <button className="iconButton iconOnly" onClick={() => edit(index)} aria-label={`Editar ${name}`} title="Editar">
                        <Pencil />
                      </button>
                      <button className="iconButton danger iconOnly" onClick={() => remove(index, name)} aria-label={`Excluir ${name}`} title="Excluir">
                        <Trash2 />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!sortedSuppliers.length ? (
            <p className="empty">Nenhum fornecedor encontrado. Ajuste a busca.</p>
          ) : null}
        </div>
      </div>

      {rankingOpen ? (
        <div className="overlay">
          <div className="systemDialog supplierRankingDialog">
            <header>
              <div>
                <small>ANÁLISE DE COMPRAS</small>
                <h2>Ranking dos fornecedores</h2>
                <p>Ordenado pelo valor total gasto em cada fornecedor.</p>
              </div>
              <button
                type="button"
                onClick={() => setRankingOpen(false)}
                aria-label="Fechar ranking dos fornecedores"
              >
                <X />
              </button>
            </header>

            <div className="supplierRankingList">
              {supplierRanking.map((item, index) => (
                <div key={item.name}>
                  <span className="supplierRankingPosition">{index + 1}º</span>
                  <div>
                    <strong>{item.name}</strong>
                    <small>
                      {item.purchases} compra{item.purchases === 1 ? "" : "s"} registrada{item.purchases === 1 ? "" : "s"}
                    </small>
                  </div>
                  <b>{brl(item.spent)}</b>
                </div>
              ))}
              {!supplierRanking.length ? (
                <p className="empty">Ainda não há compras para montar o ranking.</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function SupplierHistory({
  name,
  d,
  close,
}: {
  name: string;
  d: D;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [month, setMonth] = useState(() => {
    const latest = d.purchases
      .filter((purchase) => purchase.supplier === name)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    return latest?.date?.slice(0, 7) || today().slice(0, 7);
  });
  const [purchaseDay, setPurchaseDay] = useState("");
  const purchases = d.purchases
    .filter((purchase) => purchase.supplier === name)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const supplierType = d.supplierTypes?.[name] || "Outros";
  const isPerfumeSupplier = supplierType === "Fornecedor de perfumes";
  const supplierSince =
    d.supplierDates?.[name] ||
    (purchases.length
    ? purchases.reduce(
        (earliest, purchase) =>
          !earliest || purchase.date < earliest
            ? purchase.date
            : earliest,
        "",
      )
    : "");
  const total = purchases.reduce(
    (sum, purchase) => sum + purchase.total,
    0,
  );
  const totalUnits = purchases
    .filter((purchase) => purchase.type === "Perfume")
    .reduce(
      (sum, purchase) => sum + Math.max(0, Number(purchase.qty) || 0),
      0,
    );
  const filteredPurchases = purchases.filter((purchase) => {
    return (
      smartSearchMatch(query, purchase.description, purchase.type) &&
      (!month || purchase.date.startsWith(month)) &&
      (!purchaseDay || purchase.date === purchaseDay)
    );
  });
  return (
    <div className="overlay">
      <div className="history supplierHistory supplierHistoryImproved">
        <header className="supplierHistoryHeader">
          <div>
            <small>HISTÓRICO DE COMPRAS</small>
            <div className="supplierHistoryTitle">
              <h2>{name}</h2>
              <span>
                Fornecedor desde{" "}
                {supplierSince
                  ? dateBR(supplierSince)
                  : "data não informada"}
              </span>
            </div>
          </div>
          <button onClick={close} aria-label="Fechar histórico">
            <X />
          </button>
        </header>

        <div
          className={
            "supplierHistoryStats " +
            (isPerfumeSupplier ? "four" : "three")
          }
        >
          <div>
            <span>Compras registradas</span>
            <b>{purchases.length}</b>
          </div>
          <div>
            <span>Total comprado</span>
            <b>{brl(total)}</b>
          </div>
          {isPerfumeSupplier ? (
            <div>
              <span>Unidades compradas</span>
              <b>{totalUnits}</b>
            </div>
          ) : null}
          <div>
            <span>Última compra</span>
            <b>
              {purchases[0] ? dateBR(purchases[0].date) : "Sem compras"}
            </b>
          </div>
        </div>

        <div className="supplierHistoryContent">
          <div className="supplierHistoryContentHead">
            <div>
              <h3>Compras com este fornecedor</h3>
              <p>
                {month || purchaseDay
                  ? "Exibindo o período selecionado."
                  : "Histórico completo do fornecedor (lifetime)."}
              </p>
            </div>
          </div>

          <div className="supplierHistoryToolbar">
            <label className="supplierHistorySearch">
              <Search />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Pesquisar por produto comprado"
                aria-label="Pesquisar produto no histórico do fornecedor"
              />
            </label>
            <div className="historyMonthPicker" aria-label="Mês do histórico do fornecedor">
              <button
                type="button"
                onClick={() => setMonth((current) => shiftMonthKey(current || today().slice(0, 7), -1))}
                aria-label="Mês anterior"
              >
                <ChevronLeft />
              </button>
              <b>{month ? periodMonthLabel(month) : "Todo o histórico"}</b>
              <button
                type="button"
                onClick={() => setMonth((current) => shiftMonthKey(current || today().slice(0, 7), 1))}
                aria-label="Próximo mês"
              >
                <ChevronRight />
              </button>
              <button
                type="button"
                className="historyAllButton"
                onClick={() => {
                  setMonth("");
                  setPurchaseDay("");
                }}
              >
                Todos
              </button>
            </div>
            <button
              type="button"
              className={showFilters || purchaseDay ? "historyFilterButton active" : "historyFilterButton"}
              onClick={() => setShowFilters((visible) => !visible)}
            >
              <CalendarDays />
              Data específica
            </button>
          </div>

          {showFilters ? (
            <div className="supplierHistoryFilters compact">
              <label>
                <span>Data específica</span>
                <DateInput
                  value={purchaseDay}
                  onChange={(event) => {
                    setPurchaseDay(event.target.value);
                    if (event.target.value) setMonth("");
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setPurchaseDay("");
                  if (!month) setMonth(today().slice(0, 7));
                }}
              >
                Limpar data
              </button>
            </div>
          ) : null}

          <div className="supplierHistoryTable">
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Tipo</th>
                  <th>Produto</th>
                  <th>Quantidade</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {filteredPurchases.map((purchase) => (
                  <tr key={purchase.id}>
                    <td>{dateBR(purchase.date)}</td>
                    <td>{purchase.type}</td>
                    <td>{purchase.description}</td>
                    <td>
                      {purchase.qty}
                      {purchase.mlPerBottle
                        ? " × " + purchase.mlPerBottle + " ml"
                        : ""}
                    </td>
                    <td>
                      <b>{brl(purchase.total)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filteredPurchases.length ? (
              <p className="empty">
                Nenhuma compra encontrada com estes filtros.
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function PaymentBreakdown({
  d,
  sales,
  compact = false,
}: {
  d: D;
  sales?: V[];
  compact?: boolean;
}) {
  const sourceSales = sales || d.sales;
  const payments = [
    { name: "Pix", color: "var(--chart-payment-pix)", matches: (sale: V) => !isMarketplaceSale(sale) && ((isInstallmentSale(sale) && isInstallmentSettled(sale)) || (!isInstallmentSale(sale) && sale.payment === "Pix")) },
    { name: "Cartão de Crédito", color: "var(--chart-payment-card)", matches: (sale: V) => !isMarketplaceSale(sale) && !isInstallmentSale(sale) && sale.payment === "Cartão de Crédito" },
    { name: "À prazo", color: "var(--chart-payment-installment)", matches: (sale: V) => !isMarketplaceSale(sale) && isInstallmentSale(sale) && !isInstallmentSettled(sale) },
    { name: "Marketplace", color: "var(--chart-payment-marketplace)", matches: (sale: V) => isMarketplaceSale(sale) },
  ].map((x) => ({
    ...x,
    value: sourceSales
      .filter(
        (s) =>
          s.status !== "cancelled" &&
          !isNoCost(s) &&
          !isHistoricalSale(s) &&
          x.matches(s),
      )
      .reduce((n, s) => n + Math.max(0, s.total), 0),
  }));
  const total = payments.reduce((n, x) => n + x.value, 0);
  let cursor = 0;
  const gradient = total
    ? `conic-gradient(${payments
        .map((x) => {
          const start = (cursor / total) * 360;
          cursor += x.value;
          return `${x.color} ${start}deg ${(cursor / total) * 360}deg`;
        })
        .join(",")})`
    : "#303b4c";
  return (
    <div
      className={
        "panel dashboardMetricPanel financeChart modernPaymentChart" +
        (compact ? " compact" : "")
      }
    >
      <div className="dashboardMiniHeader">
        <h2>Vendas por forma de pagamento</h2>
        <p>Distribuição do faturamento do período selecionado.</p>
      </div>

      <div className="dashboardMiniVisual">
        <InteractiveDonutChart
          segments={payments.map((item) => ({
            label: item.name,
            value: item.value,
            color: item.color,
          }))}
          centerTop="Total vendido"
          centerBottom={brl(total)}
          className="paymentInteractiveDonut"
          infoPrefix="Forma de pagamento"
        />
      </div>

      <div className="dashboardMiniLegend paymentLegend">
        {payments.map((x) => (
          <div key={x.name}>
            <i style={{ background: x.color }} />
            <span>
              {x.name}
              <small>
                {total ? Math.round((x.value / total) * 100) : 0}% do total
              </small>
            </span>
            <b>{brl(x.value)}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

type PricingSupplyOverrides = Record<string, Record<string, number>>;
type PricingMarginOffsets = Record<string, number>;

type PricingSimulation = {
  key: string;
  label: string;
  ml: number;
  isApc: boolean;
};

type PricingMarginBand = {
  min: number;
  max: number;
  base: number;
};

const PRICING_APC_VOLUMES: Record<number, number> = {
  50: 20,
  75: 30,
  100: 40,
  125: 40,
  150: 50,
  175: 60,
  200: 60,
};

const PRICING_MARGIN_BANDS: Record<number, PricingMarginBand> = {
  1: { min: 55, max: 65, base: 60 },
  2: { min: 42, max: 48, base: 45 },
  3: { min: 38, max: 44, base: 41 },
  5: { min: 35, max: 41, base: 38 },
  7: { min: 33, max: 39, base: 36 },
  10: { min: 30, max: 37, base: 33.5 },
  15: { min: 28, max: 35, base: 31.5 },
  20: { min: 28, max: 35, base: 31.5 },
};

const PRICING_APC_MARGIN_BAND: PricingMarginBand = {
  min: 30,
  max: 37,
  base: 33.5,
};

function pricingSupplyIdentity(value: unknown) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function pricingApcVolume(bottleMl: number) {
  const normalized = Math.max(0, Math.round(Number(bottleMl) || 0));
  if (PRICING_APC_VOLUMES[normalized]) return PRICING_APC_VOLUMES[normalized];
  if (!normalized) return 0;
  return Math.max(5, Math.round((normalized * 0.4) / 5) * 5);
}

function pricingCommercialNearest(value: number) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.max(0.1, Math.round(value * 10) / 10);
}

function pricingCommercialCeil(value: number) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.max(0.9, Math.ceil(value - 0.9) + 0.9);
}

function pricingClamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function pricingParseCurrency(value: string) {
  const raw = String(value || "")
    .replace(/R\$/gi, "")
    .replace(/\s/g, "")
    .replace(/[^0-9,.-]/g, "");
  const normalized = raw.includes(",")
    ? raw.replace(/\./g, "").replace(",", ".")
    : raw;
  return Math.max(0, Number(normalized) || 0);
}

function pricingFormatCurrency(value: number) {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function pricingApcChoice(value: number) {
  if (!value) return "";
  return [20, 30, 40, 50, 60].includes(value) ? String(value) : "Outro valor";
}

/** Calculadora › Atrelar ao perfume: grava a tabela calculada nos preços de um frasco. */
function LinkPricesDialog({
  d,
  set,
  notify,
  close,
  decants,
  apc,
}: {
  d: D;
  set: any;
  notify: (message: string) => void;
  close: () => void;
  decants: Record<string, number>;
  apc?: { ml: number; price: number };
}) {
  const products = [...d.products].sort((a, b) =>
    productDisplayName(a).localeCompare(productDisplayName(b), "pt-BR", { sensitivity: "base" }),
  );
  const [productId, setProductId] = useState<number>(0);
  const product = products.find((item) => item.id === productId);
  const currentBottle = Math.max(1, Number(product?.bottleNumber) || 1);
  const bottleOptions = product
    ? Array.from(
        new Set([
          currentBottle,
          ...(product.bottleHistory || []).map((entry) => Math.max(1, Number(entry.number) || 1)),
        ]),
      ).sort((a, b) => b - a)
    : [];
  const [bottle, setBottle] = useState(0);
  const chosenBottle = bottle || currentBottle;
  const existing = product?.bottlePrices?.[String(chosenBottle)];
  const money = (value: number) =>
    value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  async function save() {
    if (!product) {
      void showAlert("Selecione o perfume.");
      return;
    }
    if (
      existing &&
      !(await askConfirm(
        `O frasco nº ${chosenBottle} de ${productDisplayName(product)} já tem preços. Substituir pelos valores desta tabela?`,
        { title: "Substituir preços", confirmLabel: "Substituir", cancelLabel: "Voltar" },
      ))
    ) {
      return;
    }
    set((state: D) => ({
      ...state,
      products: state.products.map((item) =>
        item.id === product.id
          ? (() => {
              const bottlePrices = setBottlePrice(item.bottlePrices, chosenBottle, {
                decants,
                apc: apc?.price,
                apcMl: apc?.ml,
              });
              const { bottlePrices: _old, ...rest } = item;
              return bottlePrices ? { ...rest, bottlePrices } : rest;
            })()
          : item,
      ),
    }));
    notify(`Preços atrelados ao frasco nº ${chosenBottle} de ${productDisplayName(product)}.`);
    close();
  }

  return (
    <div className="overlay appDialogOverlay">
      <div className="systemDialog linkPricesDialog">
        <header>
          <div>
            <small>CALCULADORA DE PRECIFICAÇÃO</small>
            <h2>Atrelar ao perfume</h2>
          </div>
          <button type="button" onClick={close} aria-label="Fechar">
            <X />
          </button>
        </header>
        <div className="linkPricesBody">
          <label>
            <span>Perfume</span>
            <SysSelect
              value={productId ? String(productId) : ""}
              onChange={(event) => {
                setProductId(Number(event.target.value));
                setBottle(0);
              }}
            >
              <option value="" disabled>
                Selecione o perfume
              </option>
              {products.map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {productDisplayName(item)} · frasco nº {Math.max(1, Number(item.bottleNumber) || 1)}
                  {item.stock > 0 ? "" : " · sem estoque"}
                </option>
              ))}
            </SysSelect>
          </label>
          {product ? (
            <label>
              <span>Frasco</span>
              <SysSelect value={String(chosenBottle)} onChange={(event) => setBottle(Number(event.target.value))}>
                {bottleOptions.map((number) => (
                  <option key={number} value={String(number)}>
                    nº {number}
                    {number === currentBottle ? " (atual)" : ""}
                    {product.bottlePrices?.[String(number)] ? " · já tem preços" : ""}
                  </option>
                ))}
              </SysSelect>
            </label>
          ) : null}
          <ul className="linkPricesList">
            {Object.entries(decants).map(([ml, price]) => (
              <li key={ml}>
                <span>{ml} ml</span>
                <b>{money(price)}</b>
              </li>
            ))}
            <li>
              <span>APC{apc ? ` ${apc.ml} ml` : ""}</span>
              <b>{apc ? money(apc.price) : "sem APC nesta tabela"}</b>
            </li>
          </ul>
        </div>
        <footer className="linkPricesActions">
          <button type="button" className="secondary" onClick={close}>
            Cancelar
          </button>
          <button type="button" className="primary" onClick={save}>
            <Check /> Atrelar preços
          </button>
        </footer>
      </div>
    </div>
  );
}

function PricingCalculator({
  d,
  set,
  notify,
}: {
  d: D;
  set: any;
  notify: (message: string) => void;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [category, setCategory] = useState("Designer");
  const [bottleMl, setBottleMl] = useState(0);
  const [paidInput, setPaidInput] = useState("");
  const [paidEditing, setPaidEditing] = useState(false);
  const initialApcMl = 0;
  const [apcChoice, setApcChoice] = useState("");
  const [apcMenuOpen, setApcMenuOpen] = useState(false);
  const apcSelectRef = useRef<HTMLDivElement | null>(null);
  const [customApcMl, setCustomApcMl] = useState(0);
  const paid = pricingParseCurrency(paidInput);
  const apcMl =
    apcChoice === "Outro valor"
      ? Math.max(0, Number(customApcMl) || 0)
      : apcChoice
        ? Math.max(0, Number(apcChoice) || 0)
        : 0;
  const [marginStep, setMarginStep] = useState(0);
  const [rowMarginOffsets, setRowMarginOffsets] =
    useState<PricingMarginOffsets>({});
  const [suppliesOpen, setSuppliesOpen] = useState(false);
  const [supplyOverrides, setSupplyOverrides] =
    useState<PricingSupplyOverrides>({});
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!apcMenuOpen) return;
    function closeApcMenu(event: MouseEvent) {
      if (
        apcSelectRef.current &&
        !apcSelectRef.current.contains(event.target as Node)
      ) {
        setApcMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", closeApcMenu);
    return () => document.removeEventListener("mousedown", closeApcMenu);
  }, [apcMenuOpen]);

  const isArabic = perfumeIdentity("", category).includes("arabe");
  const volumes = isArabic ? [2, 3, 5, 7, 10, 15] : [2, 3, 5, 7, 10];
  const simulations: PricingSimulation[] = [
    ...volumes.map((ml) => ({
      key: String(ml),
      label: ml + " ml",
      ml,
      isApc: false,
    })),
    ...(apcMl > 0
      ? [{ key: "apc", label: "APC " + apcMl + " ml", ml: apcMl, isApc: true }]
      : []),
  ];

  function simulationSale(simulation: PricingSimulation) {
    return {
      items: [{ ml: simulation.ml, isApc: simulation.isApc }],
      supplyOverrides: supplyOverrides[simulation.key] || {},
    };
  }

  function automaticQty(simulation: PricingSimulation, supplyName: string) {
    return (
      packagingOptions(
        { items: [{ ml: simulation.ml, isApc: simulation.isApc }] },
        d.supplies,
      ).find(
        (option) =>
          pricingSupplyIdentity(option.name) ===
          pricingSupplyIdentity(supplyName),
      )?.automaticQty || 0
    );
  }

  function effectiveQty(simulation: PricingSimulation, supplyName: string) {
    return (
      supplyOverrides[simulation.key]?.[supplyName] ??
      automaticQty(simulation, supplyName)
    );
  }

  function updateSupplyQty(
    simulation: PricingSimulation,
    supplyName: string,
    quantity: number,
  ) {
    const automatic = automaticQty(simulation, supplyName);
    const nextQuantity = Math.max(0, Number(quantity) || 0);
    setSupplyOverrides((current) => {
      const next = { ...current };
      const volumeOverrides = { ...(next[simulation.key] || {}) };
      if (nextQuantity === automatic) delete volumeOverrides[supplyName];
      else volumeOverrides[supplyName] = nextQuantity;
      if (Object.keys(volumeOverrides).length) {
        next[simulation.key] = volumeOverrides;
      } else {
        delete next[simulation.key];
      }
      return next;
    });
  }

  function resetPricingMargins() {
    setMarginStep(0);
    setRowMarginOffsets({});
  }

  function marginBand(simulation: PricingSimulation) {
    return simulation.isApc
      ? PRICING_APC_MARGIN_BAND
      : PRICING_MARGIN_BANDS[simulation.ml] || {
          min: 30,
          max: 40,
          base: 35,
        };
  }

  function targetMargin(simulation: PricingSimulation) {
    const band = marginBand(simulation);
    return pricingClamp(
      band.base + marginStep + (rowMarginOffsets[simulation.key] || 0),
      10,
      75,
    );
  }

  function adjustRowMargin(simulation: PricingSimulation, delta: number) {
    setRowMarginOffsets((current) => {
      const currentOffset = current[simulation.key] || 0;
      const nextOffset = pricingClamp(currentOffset + delta, -7, 7);
      return {
        ...current,
        [simulation.key]: nextOffset,
      };
    });
  }

  const supplyNames = Array.from(
    new Map(
      simulations
        .flatMap((simulation) =>
          packagingOptions(
            { items: [{ ml: simulation.ml, isApc: simulation.isApc }] },
            d.supplies,
          ).map((option) => [
            pricingSupplyIdentity(option.name),
            option.name,
          ] as const),
        )
        .filter(([identity]) => Boolean(identity)),
    ).values(),
  );

  const pricingReady = bottleMl > 0 && paid > 0;
  const perfumeUnitCost = pricingReady ? paid / bottleMl : 0;
  const decantRows = simulations
    .filter((simulation) => !simulation.isApc)
    .map((simulation) => {
      const supply = pricingReady
        ? packaging(simulationSale(simulation), d.supplies)
        : { total: 0, missing: [] as string[] };
      const perfumeCost = pricingReady ? perfumeUnitCost * simulation.ml : 0;
      const totalCost = pricingReady ? perfumeCost + supply.total : 0;
      const band = marginBand(simulation);
      const desiredMargin = targetMargin(simulation);
      const rawPrice =
        pricingReady && totalCost > 0
          ? totalCost / Math.max(0.01, 1 - desiredMargin / 100)
          : 0;
      return {
        ...simulation,
        perfumeCost,
        supplyCost: supply.total,
        totalCost,
        missing: supply.missing,
        band,
        targetMargin: desiredMargin,
        price: pricingCommercialNearest(rawPrice),
      };
    });

  const apcSimulation = simulations.find((simulation) => simulation.isApc);
  const apcRow = apcSimulation
    ? (() => {
        const supply = pricingReady
          ? packaging(simulationSale(apcSimulation), d.supplies)
          : { total: 0, missing: [] as string[] };
        const perfumeCost = pricingReady ? perfumeUnitCost * apcSimulation.ml : 0;
        const totalCost = pricingReady ? perfumeCost + supply.total : 0;
        const band = marginBand(apcSimulation);
        const desiredMargin = targetMargin(apcSimulation);
        const rawPrice =
          pricingReady && totalCost > 0
            ? totalCost / Math.max(0.01, 1 - desiredMargin / 100)
            : 0;
        return {
          ...apcSimulation,
          perfumeCost,
          supplyCost: supply.total,
          totalCost,
          missing: supply.missing,
          band,
          targetMargin: desiredMargin,
          price: pricingCommercialNearest(rawPrice),
        };
      })()
    : null;

  const rows = [...decantRows, ...(apcRow ? [apcRow] : [])].map((row) => ({
    ...row,
    unitPrice: row.price > 0 ? row.price / row.ml : 0,
    profit: Math.max(0, row.price - row.totalCost),
    margin:
      row.price > 0 ? ((row.price - row.totalCost) / row.price) * 100 : 0,
  }));

  const missingSupplies = Array.from(
    new Set(rows.flatMap((row) => row.missing || [])),
  );
  const tenMlSupplyCost =
    rows.find((row) => row.ml === 10 && !row.isApc)?.supplyCost || 0;

  async function copyPricingTable() {
    const text = rows
      .filter((row) => row.price > 0)
      .map((row) => {
        const volume = row.isApc
          ? "APC " + row.ml + "ml"
          : row.ml + "ml";
        const price =
          "R$" +
          row.price.toLocaleString("pt-BR", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          });
        return volume + " — " + price;
      })
      .join("\n");

    if (!text) {
      notify("Informe o valor pago para gerar a tabela de precificação.");
      return;
    }

    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    setCopied(true);
    notify("Tabela de precificação copiada.");
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="pricingWorkspace">
      {linkOpen ? (
        <LinkPricesDialog
          d={d}
          set={set}
          notify={notify}
          close={() => setLinkOpen(false)}
          decants={Object.fromEntries(
            rows.filter((row) => !row.isApc && row.price > 0).map((row) => [String(row.ml), row.price]),
          )}
          apc={rows.find((row) => row.isApc && row.price > 0)}
        />
      ) : null}
      <div className="pricingSetupGrid">
        <div className="panel pricingInputsPanel">
          <div className="panelHeading">
            <div>
              <span className="eyebrow">Base da cotação</span>
              <h2>Dados do perfume</h2>
              <p>Informe os dados usados para calcular a tabela de venda.</p>
            </div>
            <Calculator />
          </div>

          <div className="pricingStackFields">
            <div className="pricingCategoryField">
              <Choices
                label="Categoria do perfume"
                a={["Designer", "Nicho", "Árabe"]}
                v={category}
                set={(value) => {
                  setCategory(value);
                  resetPricingMargins();
                  setSupplyOverrides({});
                }}
              />
            </div>

            <label>
              <span>ML total do frasco</span>
              <input
                type="number"
                min="1"
                step="1"
                value={bottleMl || ""}
                onChange={(event) => {
                  const value = Math.max(0, Number(event.target.value) || 0);
                  setBottleMl(value);
                  resetPricingMargins();
                  setApcChoice("");
                  setCustomApcMl(0);
                  setSupplyOverrides({});
                }}
              />
            </label>

            <label>
              <span>Valor total pago</span>
              <input
                className="pricingCurrencyInput"
                type="text"
                inputMode="decimal"
                placeholder="R$ 0,00"
                value={
                  paidEditing
                    ? paidInput
                    : paid > 0
                      ? pricingFormatCurrency(paid)
                      : ""
                }
                onFocus={() => {
                  setPaidEditing(true);
                  if (paid > 0) {
                    setPaidInput(
                      paid.toLocaleString("pt-BR", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      }),
                    );
                  }
                }}
                onChange={(event) => {
                  setPaidInput(event.target.value);
                  resetPricingMargins();
                }}
                onBlur={() => {
                  const value = pricingParseCurrency(paidInput);
                  setPaidInput(value > 0 ? pricingFormatCurrency(value) : "");
                  setPaidEditing(false);
                }}
              />
            </label>

            <div className="pricingApcField">
              <span className="pricingApcLabel">APC</span>
              <div className="pricingApcSelect" ref={apcSelectRef}>
                <button
                  type="button"
                  className="pricingApcSelectTrigger"
                  aria-haspopup="listbox"
                  aria-expanded={apcMenuOpen}
                  onClick={() => setApcMenuOpen((open) => !open)}
                >
                  <span>
                    {apcChoice === "Outro valor"
                      ? "Outro valor"
                      : apcChoice
                        ? apcChoice + " ml"
                        : "Selecione..."}
                  </span>
                  <ChevronDown className={apcMenuOpen ? "open" : ""} />
                </button>

                {apcMenuOpen ? (
                  <div className="pricingApcSelectMenu" role="listbox">
                    {["20", "30", "40", "50", "60", "Outro valor"].map(
                      (option) => {
                        const selected = apcChoice === option;
                        return (
                          <button
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className={selected ? "selected" : ""}
                            key={option}
                            onClick={() => {
                              if (option === "Outro valor" && !customApcMl) {
                                setCustomApcMl(
                                  apcMl || pricingApcVolume(bottleMl),
                                );
                              }
                              setApcChoice(option);
                              setApcMenuOpen(false);
                              resetPricingMargins();
                              setSupplyOverrides((current) => {
                                const next = { ...current };
                                delete next.apc;
                                return next;
                              });
                            }}
                          >
                            <span>
                              {option === "Outro valor"
                                ? "Outro valor"
                                : option + " ml"}
                            </span>
                            {selected ? <Check /> : null}
                          </button>
                        );
                      },
                    )}
                  </div>
                ) : null}
              </div>

              {apcChoice === "Outro valor" ? (
                <label className="pricingCustomApc">
                  <span>Outro valor do APC (ml)</span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={customApcMl || ""}
                    onChange={(event) => {
                      setCustomApcMl(
                        Math.max(0, Number(event.target.value) || 0),
                      );
                      resetPricingMargins();
                      setSupplyOverrides((current) => {
                        const next = { ...current };
                        delete next.apc;
                        return next;
                      });
                    }}
                  />
                </label>
              ) : null}
            </div>
          </div>
        </div>

        <div className="panel pricingControlPanel">
          <div className="panelHeading">
            <div>
              <span className="eyebrow">Ajuste geral</span>
              <h2>Margem da tabela</h2>
              <p>
                Use − ou + para reduzir ou elevar todas as margens dentro das
                faixas comerciais.
              </p>
            </div>
            <TrendingUp />
          </div>

          <div className="pricingMarginControl">
            <button
              type="button"
              aria-label="Reduzir margem geral"
              disabled={marginStep <= -7}
              onClick={() => setMarginStep((value) => Math.max(-7, value - 1))}
            >
              <Minus />
            </button>
            <div>
              <b>
                {marginStep > 0 ? "+" : ""}
                {marginStep} p.p.
              </b>
              <small>Ajuste aplicado às margens-base</small>
            </div>
            <button
              type="button"
              aria-label="Aumentar margem geral"
              disabled={marginStep >= 7}
              onClick={() => setMarginStep((value) => Math.min(7, value + 1))}
            >
              <Plus />
            </button>
          </div>

          <div className="pricingQuickMetrics">
            <div>
              <span>Custo do perfume</span>
              <b>{brl(perfumeUnitCost)}/ml</b>
            </div>
            <div>
              <span>Insumos · 10 ml</span>
              <b>{brl(tenMlSupplyCost)}</b>
            </div>
            <div>
              <span>APC selecionado</span>
              <b>{apcMl ? apcMl + " ml" : "—"}</b>
            </div>
            <div>
              <span>Faixa-base APC</span>
              <b>30% a 37%</b>
            </div>
          </div>

          <button
            type="button"
            className="secondary pricingSuppliesButton"
            onClick={() => setSuppliesOpen(true)}
          >
            <SlidersHorizontal />
            Editar insumos da margem
          </button>
        </div>
      </div>

      {missingSupplies.length ? (
        <div className="pricingWarning" role="alert">
          <b>Há insumos sem custo cadastrado.</b>
          <span>
            A margem ficará mais otimista até cadastrar o custo de:{" "}
            {missingSupplies.join(", ")}.
          </span>
        </div>
      ) : null}

      <div className="panel pricingTablePanel">
        <div className="panelHeading">
          <div>
            <span className="eyebrow">Tabela sugerida</span>
            <h2>Preços de venda</h2>
          </div>
          <div className="pricingPanelActions">
            <button
              type="button"
              className="secondary pricingResetButton"
              onClick={resetPricingMargins}
              disabled={
                marginStep === 0 && !Object.values(rowMarginOffsets).some(Boolean)
              }
            >
              <RotateCcw />
              Resetar
            </button>
            <button
              type="button"
              className="secondary pricingCopyButton"
              onClick={copyPricingTable}
            >
              <Copy />
              {copied ? "Copiado" : "Copiar tabela"}
            </button>
            <button
              type="button"
              className="secondary pricingLinkButton"
              onClick={() => {
                if (!rows.some((row) => row.price > 0)) {
                  notify("Informe o valor pago para gerar a tabela antes de atrelar.");
                  return;
                }
                setLinkOpen(true);
              }}
            >
              <Link2 />
              Atrelar ao perfume
            </button>
            <span className="pricingPanelIcon" aria-hidden="true">
              <DollarSign />
            </span>
          </div>
        </div>

        <div className="pricingTableWrap">
          <table className="pricingTable">
            <thead>
              <tr>
                <th>Volume</th>
                <th>Preço sugerido</th>
                <th>Preço/ml</th>
                <th>Custo perfume</th>
                <th>Insumos</th>
                <th>Custo total</th>
                <th>Lucro</th>
                <th className="pricingMarginHeader">Margem</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className={row.isApc ? "pricingApcRow" : ""}>
                  <td>
                    <b>{row.label}</b>
                    {row.isApc ? <small>Frasco + caixa originais</small> : null}
                  </td>
                  <td className="pricingSuggestedPrice">
                    {brl(row.price || 0)}
                  </td>
                  <td>{brl(row.unitPrice || 0)}</td>
                  <td>{brl(row.perfumeCost)}</td>
                  <td>{brl(row.supplyCost)}</td>
                  <td>{brl(row.totalCost)}</td>
                  <td className="pricingProfit">
                    {brl(row.profit || 0)}
                  </td>
                  <td className="pricingMarginColumn">
                    <div className="pricingMarginCell">
                      <b className="pricingMarginValue">
                        {(row.margin || 0).toFixed(1).replace(".", ",") + "%"}
                      </b>
                      <div className="pricingRowMarginButtons">
                        <button
                          type="button"
                          aria-label={"Aumentar margem de " + row.label}
                          disabled={!pricingReady || (rowMarginOffsets[row.key] || 0) >= 7}
                          onClick={() => adjustRowMargin(row, 1)}
                        >
                          <Plus />
                        </button>
                        <button
                          type="button"
                          aria-label={"Reduzir margem de " + row.label}
                          disabled={!pricingReady || (rowMarginOffsets[row.key] || 0) <= -7}
                          onClick={() => adjustRowMargin(row, -1)}
                        >
                          <Minus />
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="pricingMethodNote">
          <b>Como o cálculo funciona</b>
          <span>
            Margem = (preço de venda − custo do perfume − insumos) ÷ preço de venda.
          </span>
        </div>
      </div>

      {suppliesOpen ? (
        <div
          className="overlay pricingSuppliesOverlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSuppliesOpen(false);
          }}
        >
          <div
            className="systemDialog pricingSupplyModal"
            role="dialog"
            aria-modal="true"
            aria-label="Editar insumos da margem"
          >
            <header>
              <div>
                <span className="eyebrow">Custos operacionais</span>
                <h2>Insumos considerados por volume</h2>
                <p>
                  As quantidades começam com a mesma regra usada nas vendas.
                  Assim, 15 ml usa automaticamente 2 frascos de 10 ml.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar editor de insumos"
                onClick={() => setSuppliesOpen(false)}
              >
                <X />
              </button>
            </header>

            <div className="pricingSupplyModalBody">
              <div className="pricingSupplyActions">
                <small>
                  Edite apenas o que quiser simular. Quantidades alteradas ficam
                  destacadas em dourado.
                </small>
                <button
                  type="button"
                  className="secondary"
                  disabled={!Object.keys(supplyOverrides).length}
                  onClick={() => setSupplyOverrides({})}
                >
                  <RotateCcw />
                  Restaurar automático
                </button>
              </div>

              <div className="pricingSupplyTableWrap">
                <table className="pricingSupplyTable">
                  <thead>
                    <tr>
                      <th>Insumo</th>
                      <th>Custo unit.</th>
                      {simulations.map((simulation) => (
                        <th key={simulation.key}>{simulation.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {supplyNames.map((name) => {
                      const supply = d.supplies.find(
                        (item) =>
                          pricingSupplyIdentity(item.name) ===
                          pricingSupplyIdentity(name),
                      );
                      return (
                        <tr key={name}>
                          <td>
                            <b>{name}</b>
                            {!supply || supply.cost == null ? (
                              <small className="pricingMissingCost">
                                Custo não cadastrado
                              </small>
                            ) : null}
                          </td>
                          <td>{supply?.cost != null ? brl(supply.cost) : "—"}</td>
                          {simulations.map((simulation) => {
                            const auto = automaticQty(simulation, name);
                            const value = effectiveQty(simulation, name);
                            const overridden =
                              supplyOverrides[simulation.key]?.[name] != null;
                            return (
                              <td key={simulation.key}>
                                <input
                                  className={overridden ? "overridden" : ""}
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={value}
                                  title={"Automático: " + auto}
                                  onChange={(event) =>
                                    updateSupplyQty(
                                      simulation,
                                      name,
                                      Number(event.target.value),
                                    )
                                  }
                                />
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <footer className="pricingSupplyModalFooter">
              <button
                type="button"
                className="primary"
                onClick={() => setSuppliesOpen(false)}
              >
                Concluir
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const LEGACY_REVENUE_2026: Record<string, number> = {
  "2026-06": 14105,
  "2026-07": 8047.21,
  "2026-08": 13013.03,
};


type AchievementMetric =
  | "revenueHistory"
  | "revenueMonth"
  | "ordersHistory"
  | "ordersMonth";

type AchievementDefinition = {
  id: string;
  metric: AchievementMetric;
  threshold: number;
  badgeValue: string;
  badgeLabel: "FATURADOS" | "PEDIDOS";
  title: string;
  qualifier: "Histórico" | "Em um único mês";
};

const ACHIEVEMENTS: AchievementDefinition[] = [
  ...[
    [50_000, "50K"],
    [100_000, "100K"],
    [200_000, "200K"],
    [350_000, "350K"],
    [500_000, "500K"],
    [800_000, "800K"],
    [1_000_000, "1M"],
  ].map(([threshold, badgeValue]) => ({
    id: `revenue-history-${threshold}`,
    metric: "revenueHistory" as const,
    threshold: Number(threshold),
    badgeValue: String(badgeValue),
    badgeLabel: "FATURADOS" as const,
    title: `${badgeValue} faturados`,
    qualifier: "Histórico" as const,
  })),
  ...[
    [30_000, "30K"],
    [50_000, "50K"],
    [100_000, "100K"],
    [150_000, "150K"],
    [200_000, "200K"],
  ].map(([threshold, badgeValue]) => ({
    id: `revenue-month-${threshold}`,
    metric: "revenueMonth" as const,
    threshold: Number(threshold),
    badgeValue: String(badgeValue),
    badgeLabel: "FATURADOS" as const,
    title: `${badgeValue} faturados`,
    qualifier: "Em um único mês" as const,
  })),
  ...[
    [500, "500"],
    [1_000, "1000"],
    [2_000, "2000"],
    [3_500, "3500"],
    [5_000, "5000"],
  ].map(([threshold, badgeValue]) => ({
    id: `orders-history-${threshold}`,
    metric: "ordersHistory" as const,
    threshold: Number(threshold),
    badgeValue: String(badgeValue),
    badgeLabel: "PEDIDOS" as const,
    title: `${Number(threshold).toLocaleString("pt-BR")} pedidos`,
    qualifier: "Histórico" as const,
  })),
  ...[
    [100, "100"],
    [150, "150"],
    [300, "300"],
  ].map(([threshold, badgeValue]) => ({
    id: `orders-month-${threshold}`,
    metric: "ordersMonth" as const,
    threshold: Number(threshold),
    badgeValue: String(badgeValue),
    badgeLabel: "PEDIDOS" as const,
    title: `${threshold} pedidos`,
    qualifier: "Em um único mês" as const,
  })),
];

function achievementMonthlyRows(d: D) {
  const startMonth = "2026-06";
  const currentMonth = today().slice(0, 7);
  const months: string[] = [];
  let cursor = startMonth;
  while (cursor <= currentMonth && months.length < 120) {
    months.push(cursor);
    cursor = shiftMonthKey(cursor, 1);
  }
  return months.map((monthKey) => {
    const legacy = Object.prototype.hasOwnProperty.call(LEGACY_REVENUE_2026, monthKey);
    const monthSales = d.sales.filter(
      (sale) =>
        sale.status !== "cancelled" &&
        !isNoCost(sale) &&
        String(sale.date || "").startsWith(monthKey),
    );
    const operationalSales = monthSales.filter((sale) => !isHistoricalSale(sale));
    return {
      revenue: legacy
        ? LEGACY_REVENUE_2026[monthKey]
        : monthSales.reduce(
            (sum, sale) => sum + Math.max(0, Number(sale.total) || 0),
            0,
          ),
      orders: operationalSales.length,
    };
  });
}

function achievementValue(
  achievement: AchievementDefinition,
  metrics: {
    historicalRevenue: number;
    bestRevenueMonth: number;
    historicalOrders: number;
    bestOrdersMonth: number;
  },
) {
  switch (achievement.metric) {
    case "revenueHistory":
      return metrics.historicalRevenue;
    case "revenueMonth":
      return metrics.bestRevenueMonth;
    case "ordersHistory":
      return metrics.historicalOrders;
    case "ordersMonth":
      return metrics.bestOrdersMonth;
  }
}

function achievementRule(achievement: AchievementDefinition) {
  if (achievement.metric === "revenueHistory") {
    return `Alcançar ${brl(achievement.threshold)} em faturamento acumulado pela DAF.`;
  }
  if (achievement.metric === "revenueMonth") {
    return `Alcançar ${brl(achievement.threshold)} em faturamento dentro de um único mês.`;
  }
  if (achievement.metric === "ordersHistory") {
    return `Registrar ${achievement.threshold.toLocaleString("pt-BR")} pedidos válidos ao longo da história da DAF.`;
  }
  return `Registrar ${achievement.threshold.toLocaleString("pt-BR")} pedidos válidos dentro de um único mês.`;
}

function drawPlaqueStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
) {
  ctx.beginPath();
  for (let point = 0; point < 10; point += 1) {
    const radius = point % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (Math.PI * point) / 5;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (point === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function drawPlaqueLeaf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  width: number,
  height: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.ellipse(0, 0, width, height, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

type AchievementPlaque = { file: string; frame: "30x40" | "25x30" };

// Placas de download (arte para emoldurar). As metas mais difíceis vão em
// quadros 30x40 cm (proporção 3:4); as demais em quadros 25x30 cm (5:6).
const APPROVED_ACHIEVEMENT_PLAQUES: Record<string, AchievementPlaque> = {
  "revenueHistory:100000": { file: "/achievements/plaques/faturados-100k.png", frame: "25x30" },
  "revenueHistory:200000": { file: "/achievements/plaques/faturados-200k.png", frame: "25x30" },
  "revenueHistory:350000": { file: "/achievements/plaques/faturados-350k.png", frame: "25x30" },
  "revenueHistory:500000": { file: "/achievements/plaques/faturados-500k.png", frame: "30x40" },
  "revenueHistory:800000": { file: "/achievements/plaques/faturados-800k.png", frame: "30x40" },
  "revenueHistory:1000000": { file: "/achievements/plaques/faturados-1m.png", frame: "30x40" },
  "ordersHistory:1000": { file: "/achievements/plaques/pedidos-1000.png", frame: "25x30" },
  "ordersHistory:2000": { file: "/achievements/plaques/pedidos-2000.png", frame: "25x30" },
  "ordersHistory:3500": { file: "/achievements/plaques/pedidos-3500.png", frame: "30x40" },
  "ordersHistory:5000": { file: "/achievements/plaques/pedidos-5000.png", frame: "30x40" },
};

function achievementPlaque(achievement: AchievementDefinition) {
  return APPROVED_ACHIEVEMENT_PLAQUES[`${achievement.metric}:${achievement.threshold}`];
}

async function downloadAchievementPlaque(achievement: AchievementDefinition) {
  // Apenas as conquistas históricas explicitamente aprovadas usam artes PNG.
  // Mantém o renderizador atual como fallback para assets ainda não publicados.
  const plaque = achievementPlaque(achievement);
  if (plaque) {
    try {
      const response = await fetch(plaque.file);
      if (response.ok && response.headers.get("content-type")?.includes("image/png")) {
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `DAF-${achievement.badgeValue}-${achievement.badgeLabel.toLowerCase()}-quadro-${plaque.frame}cm.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        return;
      }
    } catch {
      // Usa a arte anterior caso o arquivo não esteja disponível.
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 2000;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const gold = ctx.createLinearGradient(0, 0, 1600, 2000);
  gold.addColorStop(0, "#764608");
  gold.addColorStop(0.18, "#e6a72d");
  gold.addColorStop(0.37, "#fff0a0");
  gold.addColorStop(0.53, "#c77a10");
  gold.addColorStop(0.72, "#ffd760");
  gold.addColorStop(1, "#6e4208");

  const innerGold = ctx.createLinearGradient(180, 80, 1320, 1840);
  innerGold.addColorStop(0, "#8a5511");
  innerGold.addColorStop(0.33, "#f6c94f");
  innerGold.addColorStop(0.58, "#fff0a0");
  innerGold.addColorStop(0.74, "#9e6110");
  innerGold.addColorStop(1, "#ffe17a");

  const background = ctx.createLinearGradient(0, 0, 1600, 2000);
  background.addColorStop(0, "#070707");
  background.addColorStop(0.46, "#191611");
  background.addColorStop(1, "#040404");
  ctx.fillStyle = "#020202";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Moldura premium da arte emoldurável.
  ctx.fillStyle = "#0b0b0b";
  ctx.fillRect(36, 36, 1528, 1928);
  ctx.strokeStyle = "#272727";
  ctx.lineWidth = 36;
  ctx.strokeRect(58, 58, 1484, 1884);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 18;
  ctx.strokeRect(92, 92, 1416, 1816);
  ctx.strokeStyle = "#4b2d08";
  ctx.lineWidth = 8;
  ctx.strokeRect(119, 119, 1362, 1762);
  ctx.fillStyle = background;
  ctx.fillRect(132, 132, 1336, 1736);

  const facets: Array<Array<[number, number]>> = [
    [[132,132],[630,132],[380,610],[132,760]],
    [[1468,132],[1110,132],[1310,525],[1468,710]],
    [[132,1868],[132,1510],[445,1660],[620,1868]],
    [[1468,1868],[1468,1480],[1185,1650],[995,1868]],
    [[610,132],[1050,132],[900,520],[470,680]],
  ];
  facets.forEach((points,index) => {
    ctx.beginPath();
    points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.closePath();
    ctx.fillStyle = index % 2 ? "rgba(213,151,39,.15)" : "rgba(255,255,255,.035)";
    ctx.fill();
    ctx.strokeStyle = index % 2 ? "rgba(230,174,55,.28)" : "rgba(255,255,255,.055)";
    ctx.lineWidth = 4;
    ctx.stroke();
  });

  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.moveTo(132,132); ctx.lineTo(520,132); ctx.lineTo(270,510); ctx.lineTo(132,620); ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(1468,1320); ctx.lineTo(1468,1868); ctx.lineTo(1105,1868); ctx.lineTo(1375,1435); ctx.closePath(); ctx.fill();

  try {
    const logo = new window.Image();
    logo.src = LOGO;
    await new Promise<void>((resolve, reject) => {
      logo.onload = () => resolve();
      logo.onerror = () => reject(new Error("LOGO_LOAD_FAILED"));
      if (logo.complete && logo.naturalWidth) resolve();
    });
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.shadowColor = "rgba(0,0,0,.72)";
    ctx.shadowBlur = 18;
    ctx.drawImage(logo, 420, 205, 760, 535);
    ctx.restore();
  } catch {
    ctx.textAlign = "center";
    ctx.fillStyle = gold;
    ctx.font = "700 190px Georgia, 'Times New Roman', serif";
    ctx.fillText("DAF", 800, 420);
    ctx.font = "600 62px Georgia, 'Times New Roman', serif";
    ctx.fillText("— S P L I T S —", 800, 545);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0,0,0,.92)";
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 16;

  const mainSize =
    achievement.badgeValue.length >= 5
      ? 345
      : achievement.badgeValue.length === 4
        ? 405
        : 510;
  ctx.font = `950 ${mainSize}px Arial, Helvetica, sans-serif`;
  ctx.fillStyle = innerGold;
  ctx.strokeStyle = "#6f3d05";
  ctx.lineWidth = 7;
  ctx.strokeText(achievement.badgeValue, 800, 1030);
  ctx.fillText(achievement.badgeValue, 800, 1030);

  ctx.font = "950 145px Arial, Helvetica, sans-serif";
  ctx.fillStyle = "#f7f1e5";
  ctx.strokeStyle = "rgba(0,0,0,.72)";
  ctx.lineWidth = 6;
  ctx.strokeText(achievement.badgeLabel, 800, 1390);
  ctx.fillText(achievement.badgeLabel, 800, 1390);

  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = gold;
  ctx.strokeStyle = gold;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(365,1565); ctx.lineTo(610,1565);
  ctx.moveTo(990,1565); ctx.lineTo(1235,1565);
  ctx.stroke();
  drawPlaqueStar(ctx,705,1565,33,14);
  drawPlaqueStar(ctx,800,1565,54,23);
  drawPlaqueStar(ctx,895,1565,33,14);

  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(800 + side * 420, 1695);
    ctx.quadraticCurveTo(800 + side * 560, 1640, 800 + side * 610, 1495);
    ctx.stroke();
    for (let leaf = 0; leaf < 7; leaf += 1) {
      const x = 800 + side * (450 + leaf * 24);
      const y = 1680 - leaf * 27;
      drawPlaqueLeaf(ctx, x, y, side * -0.7, 17, 43);
    }
  }

  ctx.shadowColor = "transparent";
  ctx.strokeStyle = gold;
  ctx.lineWidth = 13;
  ctx.beginPath();
  ctx.moveTo(410,1780); ctx.lineTo(800,1885); ctx.lineTo(1190,1780);
  ctx.stroke();
  ctx.strokeStyle = "#8b5610";
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(470,1810); ctx.lineTo(800,1900); ctx.lineTo(1130,1810);
  ctx.stroke();

  const link = document.createElement("a");
  const kind = achievement.metric.includes("Month") ? "mensal" : "historico";
  link.download = `DAF-${achievement.badgeValue}-${achievement.badgeLabel.toLowerCase()}-${kind}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

const REVENUE_BADGE_PNGS: Record<string, string> = {
  "30K": "/achievements/faturados-30k.png",
  "50K": "/achievements/faturados-50k.png",
  "100K": "/achievements/faturados-100k.png",
  "150K": "/achievements/faturados-150k.png",
  "200K": "/achievements/faturados-200k.png",
  "350K": "/achievements/faturados-350k.png",
  "500K": "/achievements/faturados-500k.png",
  "800K": "/achievements/faturados-800k.png",
  "1M": "/achievements/faturados-1m.png",
};

const ORDER_BADGE_PNGS: Record<string, string> = {
  "100": "/achievements/pedidos-100.png",
  "150": "/achievements/pedidos-150.png",
  "300": "/achievements/pedidos-300.png",
  "500": "/achievements/pedidos-500.png",
  "1000": "/achievements/pedidos-1000.png",
  "2000": "/achievements/pedidos-2000.png",
  "3500": "/achievements/pedidos-3500.png",
  "5000": "/achievements/pedidos-5000.png",
};

function AchievementBadge({
  achievement,
  unlocked,
  large = false,
}: {
  achievement: AchievementDefinition;
  unlocked: boolean;
  large?: boolean;
}) {
  // Os selos de faturamento e pedidos usam os PNGs aprovados,
  // preservando a arte. Somente o estado bloqueado recebe o filtro visual.
  const approvedBadgePng =
    achievement.badgeLabel === "FATURADOS"
      ? REVENUE_BADGE_PNGS[achievement.badgeValue]
      : ORDER_BADGE_PNGS[achievement.badgeValue];

  if (approvedBadgePng) {
    return (
      <div
        className={[
          "achievementBadgeArt",
          "achievementBadgePng",
          unlocked ? "unlocked" : "locked",
          large ? "large" : "",
        ].filter(Boolean).join(" ")}
        aria-hidden="true"
      >
        <img
          src={approvedBadgePng}
          alt=""
          loading={large ? "eager" : "lazy"}
          draggable={false}
        />
      </div>
    );
  }

  return (
    <div
      className={[
        "achievementBadgeArt",
        unlocked ? "unlocked" : "locked",
        large ? "large" : "",
        achievement.badgeValue.length >= 5 ? "compactValue" : "",
      ].filter(Boolean).join(" ")}
      aria-hidden="true"
    >
      <div className="achievementBadgeOuter">
        <div className="achievementBadgeInner">
          <span className="achievementBadgeFacet facetA" />
          <span className="achievementBadgeFacet facetB" />
          <span className="achievementBadgeFacet facetC" />
          <span className="achievementBadgeSparkle sparkleA">✦</span>
          <span className="achievementBadgeSparkle sparkleB">✦</span>
          <span className="achievementBadgeSparkle sparkleC">✦</span>
          <img className="achievementBadgeLogo" src={LOGO} alt="" />
          <b className="achievementBadgeValue">{achievement.badgeValue}</b>
          <span className="achievementBadgeLabel">{achievement.badgeLabel}</span>
          <span className="achievementBadgeOrnament">
            <i />
            <b>★</b>
            <strong>★</strong>
            <b>★</b>
            <i />
          </span>
        </div>
      </div>
    </div>
  );
}

function AchievementDetailModal({
  achievement,
  unlocked,
  close,
}: {
  achievement: AchievementDefinition;
  unlocked: boolean;
  close: () => void;
}) {
  return (
    <div className="overlay achievementDetailOverlay" onMouseDown={close}>
      <div
        className="systemDialog achievementDetailDialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <small>CONQUISTA DAF</small>
            <h2>{achievement.title}</h2>
          </div>
          <button type="button" onClick={close} aria-label="Fechar conquista">
            <X />
          </button>
        </header>

        <div className="achievementDetailBody">
          <AchievementBadge achievement={achievement} unlocked={unlocked} large />
          <div className="achievementDetailInfo">
            <span className={unlocked ? "achievementStatus unlocked" : "achievementStatus locked"}>
              {unlocked ? <Check /> : <Trophy />}
              {unlocked ? "Conquista alcançada" : "Ainda não alcançada"}
            </span>
            <div>
              <small>REGRA</small>
              <p>{achievementRule(achievement)}</p>
            </div>
            <div>
              <small>TIPO</small>
              <p>{achievement.qualifier}</p>
            </div>
            {achievementPlaque(achievement) ? (
              <div>
                <small>QUADRO</small>
                <p>{achievementPlaque(achievement)!.frame.replace("x", " × ")} cm</p>
              </div>
            ) : null}
          </div>
        </div>

        <footer className="achievementDetailFooter">
          <button type="button" className="secondary" onClick={close}>
            Fechar
          </button>
          {unlocked && Boolean(achievementPlaque(achievement)) ? (
            <button
              type="button"
              className="primary achievementDownloadModal"
              onClick={() => void downloadAchievementPlaque(achievement)}
            >
              <Download />
              Baixar PNG para quadro {achievementPlaque(achievement)?.frame.replace("x", "×")} cm
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

function Achievements({ d }: { d: D }) {
  const [selectedAchievement, setSelectedAchievement] =
    useState<AchievementDefinition | null>(null);

  const rows = achievementMonthlyRows(d);
  const metrics = {
    historicalRevenue: rows.reduce((sum, row) => sum + row.revenue, 0),
    bestRevenueMonth: rows.reduce((best, row) => Math.max(best, row.revenue), 0),
    historicalOrders: d.sales.filter(
      (sale) =>
        sale.status !== "cancelled" &&
        !isNoCost(sale) &&
        !isHistoricalSale(sale),
    ).length,
    bestOrdersMonth: rows.reduce((best, row) => Math.max(best, row.orders), 0),
  };

  return (
    <div className="achievementsPage">
      <div className="achievementGrid">
        {ACHIEVEMENTS.map((achievement) => {
          const unlocked =
            achievementValue(achievement, metrics) >= achievement.threshold;
          return (
            <button
              type="button"
              className={"achievementCard " + (unlocked ? "unlocked" : "locked")}
              key={achievement.id}
              onClick={() => setSelectedAchievement(achievement)}
            >
              <AchievementBadge achievement={achievement} unlocked={unlocked} />
              <span className="achievementCardCopy">
                <strong>{achievement.title}</strong>
                <small>{achievement.qualifier}</small>
                <em>{unlocked ? "Conquista alcançada" : "Conquista bloqueada"}</em>
              </span>
            </button>
          );
        })}
      </div>

      {selectedAchievement ? (
        <AchievementDetailModal
          achievement={selectedAchievement}
          unlocked={
            achievementValue(selectedAchievement, metrics) >=
            selectedAchievement.threshold
          }
          close={() => setSelectedAchievement(null)}
        />
      ) : null}
    </div>
  );
}

function RevenueHistoryModal({
  d,
  close,
}: {
  d: D;
  close: () => void;
}) {
  const startMonth = "2026-06";
  const currentMonth = today().slice(0, 7);
  const months: string[] = [];
  let cursor = startMonth;
  while (cursor <= currentMonth && months.length < 120) {
    months.push(cursor);
    cursor = shiftMonthKey(cursor, 1);
  }

  const rows = months.map((monthKey) => {
    const legacy = Object.prototype.hasOwnProperty.call(
      LEGACY_REVENUE_2026,
      monthKey,
    );
    const revenue = legacy
      ? LEGACY_REVENUE_2026[monthKey]
      : d.sales
          .filter(
            (sale) =>
              sale.status !== "cancelled" &&
              !isNoCost(sale) &&
              String(sale.date || "").startsWith(monthKey),
          )
          .reduce(
            (sum, sale) => sum + Math.max(0, Number(sale.total) || 0),
            0,
          );
    const orders = legacy
      ? undefined
      : d.sales.filter(
          (sale) =>
            sale.status !== "cancelled" &&
            !isNoCost(sale) &&
            String(sale.date || "").startsWith(monthKey),
        ).length;
    return { monthKey, revenue, orders, legacy };
  });

  const total = rows.reduce((sum, row) => sum + row.revenue, 0);
  return (
    <div className="overlay">
      <div className="systemDialog revenueHistoryDialog">
        <header>
          <div>
            <small>FINANCEIRO</small>
            <h2>Histórico de faturamento</h2>
            <p>
              Faturamento mensal desde junho de 2026, incluindo os valores
              anteriores à implantação do sistema.
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Fechar histórico de faturamento"
          >
            <X />
          </button>
        </header>

        <div className="revenueHistoryTotal">
          <b>{brl(total)}</b>
          <span>Desde Junho de 2026</span>
        </div>

        <div className="revenueHistoryList">
          {[...rows].reverse().map((row) => (
            <article key={row.monthKey} className="revenueHistoryRow">
              <div>
                <strong>
                  {periodMonthLabel(row.monthKey).replace(/^./, (letter) =>
                    letter.toUpperCase(),
                  )}
                </strong>
                <small>
                  {row.legacy
                    ? "Valor histórico informado"
                    : `${row.orders || 0} pedido${row.orders === 1 ? "" : "s"} registrado${row.orders === 1 ? "" : "s"}`}
                </small>
              </div>
              <b>{brl(row.revenue)}</b>
            </article>
          ))}
        </div>

        <footer className="revenueHistoryFooter">
          <button type="button" className="secondary" onClick={close}>
            Fechar
          </button>
        </footer>
      </div>
    </div>
  );
}

function Finance({
  d,
  totals: _totals,
  set,
  notify,
}: {
  d: D;
  totals: { gross: number; paid: number };
  set: any;
  notify: (message: string) => void;
}) {
  const [month, setMonth] = useState(today().slice(0, 7));
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const cutoff = periodCutoffDay(month);
  const defaultStart = month + "-01";
  const defaultEnd = month + "-" + String(cutoff).padStart(2, "0");
  const customRange = Boolean(customStart);
  const rangeStart = customStart || defaultStart;
  const rangeEnd =
    customStart && customEnd && customEnd >= customStart
      ? customEnd
      : customStart || defaultEnd;
  const metrics = rangeMetrics(d, rangeStart, rangeEnd);
  const inventoryCost = d.products.reduce(
    (sum, product) => sum + Math.max(0, product.stock) * product.cost,
    0,
  );
  const [view, setView] = useState<FinanceInsightId | "menu">("menu");
  const workspaceRef = useRef<HTMLDivElement>(null);
  function openView(next: FinanceInsightId | "menu") {
    setView(next);
    window.requestAnimationFrame(() =>
      workspaceRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
  }
  const currentInsight = FINANCE_INSIGHTS.find((insight) => insight.id === view);
  const payback = useMemo(() => bottlePaybackRows(d), [d]);
  const idleRows = useMemo(() => stockIdleRows(d), [d]);
  const periodText = customRange
    ? `o período ${rangeLabel(rangeStart, rangeEnd)}`
    : periodMonthLabel(month);
  const sizePreview = useMemo(() => {
    const rows = decantSizeRows(d, metrics.sales);
    return rows.length ? rows.reduce((top, row) => (row.revenue > top.revenue ? row : top), rows[0]) : undefined;
  }, [d, metrics.sales]);
  const discountPreview = useMemo(
    () => discountLines(d, metrics.sales).lines.reduce((sum, line) => sum + line.discount, 0),
    [d, metrics.sales],
  );
  const seasonPreview = useMemo(() => seasonalityData(d, "all"), [d]);
  const idle60 = idleRows
    .filter((row) => row.idleDays >= 60)
    .reduce((acc, row) => ({ value: acc.value + row.value, count: acc.count + 1 }), { value: 0, count: 0 });
  const restockSoon = useMemo(
    () => restockRows(d, 60).filter((row) => row.ml > 0 && row.daysLeft <= 15).length,
    [d],
  );
  const marketplacePendingValue = metrics.sales
    .filter(
      (sale) =>
        sale.status !== "cancelled" &&
        isMarketplaceSale(sale) &&
        marketplacePending(sale),
    )
    .reduce((sum, sale) => sum + amountDue(sale), 0);

  return (
    <div className="financeWorkspace" ref={workspaceRef}>
      <div className="workspaceToolbar financeMonthToolbar">
        <div>
          <span className="eyebrow">Centro financeiro</span>
          <h2>
            {customRange
              ? "Período personalizado"
              : periodMonthLabel(month).replace(/^./, (letter) =>
                  letter.toUpperCase(),
                )}
          </h2>
          <p>Período: {rangeLabel(rangeStart, rangeEnd)}</p>
        </div>
        <PeriodSelector
          monthKey={month}
          setMonthKey={setMonth}
          customStart={customStart}
          customEnd={customEnd}
          setCustomStart={setCustomStart}
          setCustomEnd={setCustomEnd}
        />
      </div>

      {view === "menu" ? (
        <div className="financeInsightMenu">
          {FINANCE_INSIGHTS.map((insight) => {
            const Icon = insight.icon;
            const preview =
              insight.id === "sizes"
                ? sizePreview
                  ? { value: sizePreview.key, label: `Mais vende em valor · ${brl(sizePreview.revenue)} no período` }
                  : { value: "—", label: "Sem vendas no período" }
                : insight.id === "discounts"
                  ? { value: brl(discountPreview), label: "Dado em desconto no período (sobre a tabela)" }
                  : insight.id === "seasonality"
                    ? { value: WEEKDAY_NAMES[seasonPreview.bestWeekday], label: `Melhor dia · melhor mês: ${MONTH_NAMES[seasonPreview.bestMonth]}` }
                    : insight.id === "dre"
                ? { value: brl(metrics.profit), label: "Lucro estimado no período" }
                : insight.id === "stock"
                  ? { value: brl(inventoryCost), label: "Custo dos ml disponíveis hoje" }
                  : insight.id === "orders"
                    ? {
                        value: `${metrics.margin.toFixed(1).replace(".", ",")}%`,
                        label: `Margem média · ${metrics.orders} pedido(s) no período`,
                      }
                    : insight.id === "payback"
                      ? {
                          value: `${payback.paidOff} de ${payback.currentCount}`,
                          label: "Frascos em estoque que já se pagaram",
                        }
                      : insight.id === "idle"
                        ? {
                            value: brl(idle60.value),
                            label: `Parados há 60+ dias · ${idle60.count} perfume(s)`,
                          }
                        : {
                            value: `${restockSoon} perfume(s)`,
                            label: "Acabam em até 15 dias (ritmo de 60 dias)",
                          };
            return (
              <button
                type="button"
                key={insight.id}
                className={"financeInsightButton tone-" + insight.tone}
                onClick={() => openView(insight.id)}
              >
                <span className="financeInsightIcon">
                  <Icon />
                </span>
                <span className="financeInsightText">
                  <b>{insight.title}</b>
                  <small>{insight.description}</small>
                </span>
                <span className="financeInsightPreview">
                  <strong>{preview.value}</strong>
                  <small>{preview.label}</small>
                </span>
                <ChevronRight className="financeInsightArrow" />
              </button>
            );
          })}
        </div>
      ) : (
        <div className="financeInsightView">
          <div className="financeInsightBack">
            <button type="button" className="secondary" onClick={() => openView("menu")}>
              <ChevronLeft /> Voltar
            </button>
            {currentInsight && !currentInsight.usesPeriod ? (
              <small>Este informativo não depende do período escolhido.</small>
            ) : null}
          </div>
          {view === "dre" ? (
            <div className="panel financeStatement">
              <div className="panelHeading">
                <div>
                  <span className="eyebrow">DRE gerencial</span>
                  <h2>Resultado do período</h2>
                  <p>Leitura simplificada do resultado operacional.</p>
                </div>
                <BarChart3 />
              </div>
              <div className="statementRows">
                <div><span>Receita bruta</span><b>{brl(metrics.gross)}</b></div>
                <div><span>(−) Custo dos perfumes</span><b>{brl(metrics.perfumeCost)}</b></div>
                <div><span>(−) Taxas, fretes e insumos</span><b>{brl(metrics.operatingExpenses)}</b></div>
                <div className="statementTotal"><span>Lucro estimado</span><b>{brl(metrics.profit)}</b></div>
              </div>
              <div className="financeHealthGrid">
                <div><span>Margem</span><b>{metrics.margin.toFixed(1).replace(".", ",")}%</b></div>
                <div><span>Estoque a custo</span><b>{brl(inventoryCost)}</b></div>
                <div><span>Marketplace pendente</span><b>{brl(marketplacePendingValue)}</b></div>
              </div>
            </div>
          ) : view === "stock" ? (
            <InventoryWorth d={d} />
          ) : view === "orders" ? (
            <ProfitControl d={d} sales={metrics.sales} set={set} notify={notify} initiallyOpen />
          ) : view === "sizes" ? (
            <DecantSizeInsight d={d} sales={metrics.sales} periodLabel={periodText} />
          ) : view === "discounts" ? (
            <DiscountInsight d={d} sales={metrics.sales} periodLabel={periodText} />
          ) : view === "seasonality" ? (
            <SeasonalityInsight d={d} />
          ) : view === "idle" ? (
            <StockIdle rows={idleRows} />
          ) : view === "restock" ? (
            <RestockForecast d={d} set={set} />
          ) : (
            <BottlePayback rows={payback.rows} />
          )}
        </div>
      )}
    </div>
  );
}


// ─── Informativos do Resumo financeiro ───────────────────────────────────────

type FinanceInsightId =
  | "dre"
  | "stock"
  | "orders"
  | "payback"
  | "idle"
  | "restock"
  | "sizes"
  | "discounts"
  | "seasonality";
const FINANCE_INSIGHTS: {
  id: FinanceInsightId;
  title: string;
  description: string;
  icon: typeof BarChart3;
  tone: "gold" | "blue" | "green" | "violet" | "rose" | "teal";
  usesPeriod: boolean;
}[] = [
  {
    id: "dre",
    title: "DRE gerencial",
    description: "Receita, custos e lucro do período, em formato de demonstrativo.",
    icon: ReceiptText,
    tone: "gold",
    usesPeriod: true,
  },
  {
    id: "sizes",
    title: "Tamanhos de decante",
    description: "Qual fração (2, 5, 10 ml ou APC) mais vende em valor e quantidade, e o lucro por ml.",
    icon: SlidersHorizontal,
    tone: "teal",
    usesPeriod: true,
  },
  {
    id: "discounts",
    title: "Quanto os descontos custaram",
    description: "Desconto dado sobre a tabela por mês, por perfume e por motivo.",
    icon: Tag,
    tone: "rose",
    usesPeriod: true,
  },
  {
    id: "seasonality",
    title: "Sazonalidade",
    description: "Meses e dias da semana que mais vendem e as próximas datas comerciais.",
    icon: CalendarDays,
    tone: "gold",
    usesPeriod: false,
  },
  {
    id: "stock",
    title: "Patrimônio em estoque",
    description: "Quanto vale o estoque de perfumes hoje e quanto ele pode render.",
    icon: PackageOpen,
    tone: "blue",
    usesPeriod: false,
  },
  {
    id: "orders",
    title: "Rentabilidade por pedido",
    description: "Venda, custo, despesas, lucro e margem de cada pedido do período.",
    icon: TrendingUp,
    tone: "green",
    usesPeriod: true,
  },
  {
    id: "payback",
    title: "Retorno por frasco",
    description: "Quanto falta vender de cada frasco para recuperar o valor pago.",
    icon: Target,
    tone: "violet",
    usesPeriod: false,
  },
  {
    id: "idle",
    title: "Estoque parado",
    description: "Perfumes sem venda há 30, 60 ou 90 dias e o dinheiro preso neles.",
    icon: Clock3,
    tone: "rose",
    usesPeriod: false,
  },
  {
    id: "restock",
    title: "Previsão de reposição",
    description: "Pelo ritmo de venda, em quantos dias cada frasco acaba.",
    icon: CalendarDays,
    tone: "teal",
    usesPeriod: false,
  },
];

function InventoryWorth({ d }: { d: D }) {
  const rows = d.products
    .map((product) => ({
      product,
      ml: Math.max(0, product.stock),
      value: Math.max(0, product.stock) * product.cost,
    }))
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value);
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const totalMl = rows.reduce((sum, row) => sum + row.ml, 0);
  const byCategory = Array.from(
    rows.reduce((map, row) => {
      const key = row.product.category || "Sem categoria";
      map.set(key, (map.get(key) || 0) + row.value);
      return map;
    }, new Map<string, number>()),
  ).sort((a, b) => b[1] - a[1]);
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? rows : rows.slice(0, 12);
  const percent = (value: number) =>
    total ? `${((value / total) * 100).toFixed(1).replace(".", ",")}%` : "0%";
  return (
    <div className="inventoryWorth">
      <div className="panel">
        <div className="panelHeading">
          <div>
            <span className="eyebrow">Patrimônio em estoque</span>
            <h2>Quanto vale o estoque de perfumes</h2>
            <p>
              {totalMl.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ml disponíveis em{" "}
              {rows.length} perfume(s), pelo custo de compra.
            </p>
          </div>
          <PackageOpen />
        </div>
        <InventoryProjection d={d} />
      </div>
      {byCategory.length ? (
        <div className="panel inventoryWorthCategories">
          <h3>Por categoria</h3>
          <div>
            {byCategory.map(([category, value]) => (
              <span key={category}>
                <small>{category}</small>
                <b>{brl(value)}</b>
                <em>{percent(value)}</em>
              </span>
            ))}
          </div>
        </div>
      ) : null}
      <div className="panel inventoryWorthList">
        <h3>Perfumes com mais dinheiro parado</h3>
        {!rows.length ? (
          <p className="empty">Nenhum perfume com estoque.</p>
        ) : (
          <>
            {visible.map((row) => (
              <div key={row.product.id} className="inventoryWorthRow">
                <div>
                  <b>
                    {row.product.brand} {row.product.name}
                  </b>
                  <small>
                    {row.ml.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ml ·{" "}
                    {brl(row.product.cost)}/ml
                  </small>
                </div>
                <div className="inventoryWorthBar">
                  <i style={{ width: `${total ? Math.max(2, (row.value / total) * 100) : 0}%` }} />
                </div>
                <div className="inventoryWorthValue">
                  <b>{brl(row.value)}</b>
                  <small>{percent(row.value)} do estoque</small>
                </div>
              </div>
            ))}
            {rows.length > 12 ? (
              <button type="button" className="secondary" onClick={() => setShowAll((value) => !value)}>
                {showAll ? "Mostrar só os 12 maiores" : `Ver todos os ${rows.length} perfumes`}
              </button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

type BottlePaybackRow = {
  key: string;
  product: P;
  bottleNumber: number;
  current: boolean;
  cost: number;
  costEstimated: boolean;
  revenue: number;
  soldMl: number;
  remainingMl: number;
};

/**
 * Receita de cada item de uma venda: o total da venda é dividido entre os itens
 * pelo preço de cada um (preço combinado no CRM ou tabela do frasco); sem preço
 * para todos os itens, a divisão segue o custo dos ml de cada item.
 */
function saleItemRevenues(sale: V, d: D) {
  if (isNoCost(sale)) return sale.items.map(() => 0);
  const prices = sale.items.map((item) => {
    if (Number.isFinite(item.unitPrice)) return Number(item.unitPrice);
    const product = d.products.find((p) => p.id === item.productId);
    const table = product?.bottlePrices?.[String(item.bottleNumber || product?.bottleNumber || 1)];
    const value = item.isApc ? table?.apc : table?.decants?.[String(item.ml)];
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  });
  let weights: number[];
  if (prices.every((value) => value !== undefined && value > 0)) {
    weights = prices as number[];
  } else {
    weights = sale.items.map((item) => {
      const product = d.products.find((p) => p.id === item.productId);
      return (Number(item.ml) || 0) * Number(item.unitCost ?? product?.cost ?? 0);
    });
    if (!weights.some((value) => value > 0)) weights = sale.items.map((item) => Number(item.ml) || 0);
  }
  const sum = weights.reduce((total, value) => total + value, 0);
  return weights.map((value) => (sum > 0 ? (sale.total * value) / sum : 0));
}

function bottlePaybackRows(d: D) {
  const revenue = new Map<string, number>();
  const soldMl = new Map<string, number>();
  const costMl = new Map<string, number>();
  d.sales.forEach((sale) => {
    if (sale.status === "cancelled" || isHistoricalSale(sale)) return;
    const shares = saleItemRevenues(sale, d);
    sale.items.forEach((item, index) => {
      const product = d.products.find((p) => p.id === item.productId);
      const key = `${item.productId}:${item.bottleNumber || product?.bottleNumber || 1}`;
      const ml = Number(item.ml) || 0;
      revenue.set(key, (revenue.get(key) || 0) + shares[index]);
      soldMl.set(key, (soldMl.get(key) || 0) + ml);
      costMl.set(key, (costMl.get(key) || 0) + ml * Number(item.unitCost ?? product?.cost ?? 0));
    });
  });
  const rows: BottlePaybackRow[] = [];
  d.products.forEach((product) => {
    const currentNumber = product.bottleNumber || 1;
    const numbers = new Set<number>([currentNumber]);
    (product.bottleHistory || []).forEach((entry) => numbers.add(entry.number));
    numbers.forEach((bottleNumber) => {
      const key = `${product.id}:${bottleNumber}`;
      const current = bottleNumber === currentNumber;
      const entry = product.bottleHistory?.find((item) => item.number === bottleNumber);
      const purchase =
        (entry?.purchaseId ? d.purchases.find((item) => item.id === entry.purchaseId) : undefined) ||
        d.purchases.find(
          (item) =>
            (item.productId === product.id || item.perfumeProductId === product.id) &&
            (item.bottleNumbers || []).includes(bottleNumber),
        );
      const sold = soldMl.get(key) || 0;
      const remaining = current ? Math.max(0, product.stock) : 0;
      let cost = 0;
      let costEstimated = false;
      if (purchase && Number(purchase.qty) > 0 && Number(purchase.total) > 0) {
        cost = Number(purchase.total) / Number(purchase.qty);
      } else {
        const registeredMl = Number(entry?.ml) || sold + remaining;
        const perMl = current
          ? product.cost
          : sold > 0
            ? (costMl.get(key) || 0) / sold
            : product.cost;
        cost = registeredMl * (Number(perMl) || 0);
        costEstimated = true;
      }
      if (!(cost > 0)) return;
      if (!current && !sold && !purchase) return;
      rows.push({
        key,
        product,
        bottleNumber,
        current,
        cost,
        costEstimated,
        revenue: revenue.get(key) || 0,
        soldMl: sold,
        remainingMl: remaining,
      });
    });
  });
  const currentRows = rows.filter((row) => row.current && row.remainingMl > 0);
  return {
    rows,
    currentCount: currentRows.length,
    paidOff: currentRows.filter((row) => row.revenue >= row.cost).length,
  };
}

function BottlePayback({ rows }: { rows: BottlePaybackRow[] }) {
  const [order, setOrder] = useState<"unpaid" | "paid" | "missing" | "name">("unpaid");
  const [showSoldOut, setShowSoldOut] = useState(false);
  const [query, setQuery] = useState("");
  const inStock = (row: BottlePaybackRow) => row.current && row.remainingMl > 0;
  const scope = rows.filter((row) => showSoldOut || inStock(row));
  const soldOutCount = rows.filter((row) => !inStock(row)).length;
  const invested = scope.reduce((sum, row) => sum + row.cost, 0);
  const recovered = scope.reduce((sum, row) => sum + Math.min(row.revenue, row.cost), 0);
  const missing = Math.max(0, invested - recovered);
  const profit = scope.reduce((sum, row) => sum + Math.max(0, row.revenue - row.cost), 0);
  const search = normalizeSearch(query);
  const isPaid = (row: BottlePaybackRow) => row.revenue >= row.cost;
  const byProgress = (a: BottlePaybackRow, b: BottlePaybackRow) =>
    isPaid(a) && isPaid(b) ? b.revenue - b.cost - (a.revenue - a.cost) : b.revenue / b.cost - a.revenue / a.cost;
  const list = scope
    .filter((row) => !search || normalizeSearch(`${row.product.brand} ${row.product.name}`).includes(search))
    .sort((a, b) => {
      if (order === "name")
        return (
          `${a.product.brand} ${a.product.name}`.localeCompare(`${b.product.brand} ${b.product.name}`, "pt-BR") ||
          b.bottleNumber - a.bottleNumber
        );
      if (order === "missing") return b.cost - b.revenue - (a.cost - a.revenue);
      const groupA = isPaid(a) ? 1 : 0;
      const groupB = isPaid(b) ? 1 : 0;
      if (groupA !== groupB) return order === "unpaid" ? groupA - groupB : groupB - groupA;
      return byProgress(a, b);
    });
  const unpaidCount = scope.filter((row) => !isPaid(row)).length;
  return (
    <div className="bottlePayback">
      <div className="panel">
        <div className="panelHeading">
          <div>
            <span className="eyebrow">Retorno por frasco</span>
            <h2>Quanto falta para cada frasco se pagar</h2>
            <p>
              A barra enche conforme as vendas do frasco somam o valor pago por ele. Quando passa
              do valor pago, vira lucro.
            </p>
          </div>
          <Target />
        </div>
        <div className="paybackSummary">
          <div>
            <span>Investido {showSoldOut ? "nos frascos" : "nos frascos em estoque"}</span>
            <b>{brl(invested)}</b>
          </div>
          <div>
            <span>Já recuperado</span>
            <b>{brl(recovered)}</b>
          </div>
          <div className="missing">
            <span>Falta recuperar</span>
            <b>{brl(missing)}</b>
          </div>
          <div className="profit">
            <span>Lucro dos frascos que já se pagaram</span>
            <b>{brl(profit)}</b>
          </div>
        </div>
      </div>
      <div className="panel">
        <div className="stockFilters insightFilters">
          <label>
            <Search />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar perfume ou marca" />
          </label>
          <SysSelect
            value={order}
            onChange={(event) => setOrder(event.target.value as "unpaid" | "paid" | "missing" | "name")}
            aria-label="Ordem dos frascos"
          >
            <option value="unpaid">Ainda não se pagaram primeiro</option>
            <option value="paid">Já se pagaram primeiro</option>
            <option value="missing">Maior valor faltante</option>
            <option value="name">Nome do perfume</option>
          </SysSelect>
          <button
            type="button"
            className={"stockApcFilter" + (showSoldOut ? " active" : "")}
            onClick={() => setShowSoldOut((value) => !value)}
            aria-pressed={showSoldOut}
          >
            {showSoldOut ? <Check /> : <PackageOpen />}
            Mostrar esgotados ({soldOutCount})
          </button>
        </div>
        <p className="insightCount">
          {scope.length} frasco(s) · {unpaidCount} ainda se pagando · {scope.length - unpaidCount} já se pagaram
        </p>
        {!list.length ? (
          <p className="empty">Nenhum frasco nesta visão.</p>
        ) : (
          <div className="paybackList">
            {list.map((row) => {
              const paid = isPaid(row);
              const progress = Math.max(0, Math.min(100, (row.revenue / row.cost) * 100));
              return (
                <div key={row.key} className={"paybackRow" + (paid ? " paid" : "")}>
                  <div className="paybackHead">
                    <b>
                      {row.product.brand} {row.product.name}
                      {!inStock(row) ? <em className="insightTag muted">Esgotado</em> : null}
                    </b>
                    <small>
                      Frasco nº {row.bottleNumber}
                      {row.current ? " (atual)" : ""} · pago {brl(row.cost)}
                      {row.costEstimated ? " (estimado pelo custo/ml)" : ""} · vendido {brl(row.revenue)}
                      {inStock(row)
                        ? ` · ${row.remainingMl.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ml restantes`
                        : ""}
                    </small>
                  </div>
                  {paid ? (
                    <div className="paybackPaidInfo">
                      <div className="paybackProfit">
                        <TrendingUp /> Lucro de {brl(row.revenue - row.cost)}
                      </div>
                      {inStock(row) ? (
                        <div className="paybackRemaining">
                          <b>{row.remainingMl.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ml restantes</b>
                          <small>Agora, o que vender será lucro</small>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="paybackProgress">
                      <div
                        className="paybackTrack"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(progress)}
                        aria-label={`${Math.round(progress)}% recuperado`}
                      >
                        <i style={{ width: `${progress}%` }} />
                      </div>
                      <div className="paybackMeta">
                        <span>{progress.toFixed(0)}% recuperado</span>
                        <span className="paybackMissing">Faltam {brl(row.cost - row.revenue)}</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <small className="paybackNote">
          Valor pago: o da compra do frasco (total da compra dividido pelos frascos). Sem compra
          vinculada, é estimado pelos ml do frasco × custo por ml. Valor vendido: o total das vendas
          não canceladas, dividido entre os itens de cada venda pelo preço de cada item.
        </small>
      </div>
    </div>
  );
}

const normalizeSearch = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

const DAY_MS = 86_400_000;
function daysSince(date?: string, reference = today()) {
  if (!date) return undefined;
  const from = Date.parse(`${date.slice(0, 10)}T00:00:00`);
  const to = Date.parse(`${reference}T00:00:00`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined;
  return Math.max(0, Math.round((to - from) / DAY_MS));
}
function addDaysISO(days: number) {
  const date = new Date(`${today()}T12:00:00`);
  date.setDate(date.getDate() + Math.round(days));
  return date.toISOString().slice(0, 10);
}
const shortDateBR = (value?: string) =>
  value ? value.slice(0, 10).split("-").reverse().join("/") : "—";
const formatInsightMl = (value: number) =>
  `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ml`;

/** Última venda e ml vendidos nos últimos 30/60/90 dias, por perfume. */
function productMovement(d: D) {
  const now = today();
  const stats = new Map<number, { lastSale?: string; ml30: number; ml60: number; ml90: number }>();
  d.sales.forEach((sale) => {
    if (sale.status === "cancelled" || !sale.date) return;
    const age = daysSince(sale.date, now);
    sale.items.forEach((item) => {
      const entry = stats.get(item.productId) || { ml30: 0, ml60: 0, ml90: 0 };
      if (!entry.lastSale || sale.date > entry.lastSale) entry.lastSale = sale.date.slice(0, 10);
      const ml = Number(item.ml) || 0;
      if (age !== undefined && age < 30) entry.ml30 += ml;
      if (age !== undefined && age < 60) entry.ml60 += ml;
      if (age !== undefined && age < 90) entry.ml90 += ml;
      stats.set(item.productId, entry);
    });
  });
  return stats;
}

/** Data em que o frasco atual entrou (data da compra vinculada), quando houver. */
function currentBottleStart(product: P, d: D) {
  const number = product.bottleNumber || 1;
  const entry = product.bottleHistory?.find((item) => item.number === number);
  const purchase =
    (entry?.purchaseId ? d.purchases.find((item) => item.id === entry.purchaseId) : undefined) ||
    d.purchases.find(
      (item) =>
        (item.productId === product.id || item.perfumeProductId === product.id) &&
        (item.bottleNumbers || []).includes(number),
    );
  return purchase?.date?.slice(0, 10);
}

type IdleRow = {
  product: P;
  ml: number;
  value: number;
  lastSale?: string;
  bottleStart?: string;
  idleDays: number;
  ml90: number;
  turnover: number;
};

type PerfumeGroup = { key: string; products: P[]; representative: P; stock: number };

/**
 * Junta os registros do mesmo perfume (mesmo nome exibido). O sistema pode ter um
 * registro do frasco antigo, já zerado, e outro do frasco novo com estoque: para
 * reposição e giro, o perfume só está esgotado quando todos os registros estão zerados.
 */
function perfumeGroups(d: D): PerfumeGroup[] {
  const map = new Map<string, P[]>();
  d.products.forEach((product) => {
    const key = normalizeSearch(productDisplayName(product));
    map.set(key, [...(map.get(key) || []), product]);
  });
  return [...map.entries()].map(([key, products]) => ({
    key,
    products,
    representative: [...products].sort(
      (a, b) =>
        Number(b.stock > 0) - Number(a.stock > 0) ||
        (b.bottleNumber || 1) - (a.bottleNumber || 1) ||
        b.stock - a.stock ||
        b.id - a.id,
    )[0],
    stock: products.reduce((sum, product) => sum + Math.max(0, product.stock), 0),
  }));
}

function groupMovement(group: PerfumeGroup, movement: ReturnType<typeof productMovement>) {
  let lastSale: string | undefined;
  let ml30 = 0;
  let ml60 = 0;
  let ml90 = 0;
  group.products.forEach((product) => {
    const stats = movement.get(product.id);
    if (!stats) return;
    if (stats.lastSale && (!lastSale || stats.lastSale > lastSale)) lastSale = stats.lastSale;
    ml30 += stats.ml30;
    ml60 += stats.ml60;
    ml90 += stats.ml90;
  });
  return { lastSale, ml30, ml60, ml90 };
}

function stockIdleRows(d: D) {
  const movement = productMovement(d);
  return perfumeGroups(d)
    .filter((group) => group.stock > 0)
    .map<IdleRow>((group) => {
      const product = group.representative;
      const stats = groupMovement(group, movement);
      const bottleStart = currentBottleStart(product, d);
      // Frasco recomprado depois da última venda: o dinheiro está parado desde a compra.
      const reference =
        stats.lastSale && bottleStart ? (bottleStart > stats.lastSale ? bottleStart : stats.lastSale) : stats.lastSale || bottleStart;
      const ml = group.stock;
      return {
        product,
        ml,
        value: group.products.reduce((sum, item) => sum + Math.max(0, item.stock) * item.cost, 0),
        lastSale: stats.lastSale,
        bottleStart,
        idleDays: daysSince(reference) ?? Number.POSITIVE_INFINITY,
        ml90: stats.ml90,
        turnover: ml > 0 ? stats.ml90 / ml : 0,
      };
    });
}

function StockIdle({ rows }: { rows: IdleRow[] }) {
  const [threshold, setThreshold] = useState<0 | 30 | 60 | 90>(30);
  const [order, setOrder] = useState<"value" | "days" | "turnover">("value");
  const [query, setQuery] = useState("");
  const bucket = (days: number) => rows.filter((row) => row.idleDays >= days);
  const sum = (list: IdleRow[]) => list.reduce((total, row) => total + row.value, 0);
  const totalValue = sum(rows);
  const totalMl = rows.reduce((total, row) => total + row.ml, 0);
  const totalSold90 = rows.reduce((total, row) => total + row.ml90, 0);
  const search = normalizeSearch(query);
  const list = rows
    .filter((row) => row.idleDays >= threshold)
    .filter((row) => !search || normalizeSearch(`${row.product.brand} ${row.product.name}`).includes(search))
    .sort((a, b) =>
      order === "days"
        ? b.idleDays - a.idleDays || b.value - a.value
        : order === "turnover"
          ? a.turnover - b.turnover || b.value - a.value
          : b.value - a.value,
    );
  const idleLabel = (row: IdleRow) => {
    if (!Number.isFinite(row.idleDays)) return "Sem venda registrada";
    if (row.lastSale && (!row.bottleStart || row.lastSale >= row.bottleStart))
      return `Última venda em ${shortDateBR(row.lastSale)} · há ${row.idleDays} dia(s)`;
    if (row.bottleStart)
      return `${row.lastSale ? "Sem venda" : "Nunca vendido"} desde o frasco atual (${shortDateBR(row.bottleStart)}) · ${row.idleDays} dia(s)`;
    return `Há ${row.idleDays} dia(s)`;
  };
  const tone = (days: number) => (days >= 90 ? "danger" : days >= 60 ? "warn" : days >= 30 ? "gold" : "ok");
  return (
    <div className="insightPage">
      <div className="panel">
        <div className="panelHeading">
          <div>
            <span className="eyebrow">Giro de estoque</span>
            <h2>Estoque parado</h2>
            <p>
              Perfumes sem venda há 30, 60 ou 90 dias e quanto dinheiro está preso neles. Ajuda a
              decidir promoção ou não recompra.
            </p>
          </div>
          <Clock3 />
        </div>
        <div className="insightCards">
          {([30, 60, 90] as const).map((days) => {
            const list = bucket(days);
            return (
              <button
                key={days}
                type="button"
                className={"insightCard tone-" + tone(days) + (threshold === days ? " active" : "")}
                onClick={() => setThreshold(days)}
              >
                <span>Sem venda há {days}+ dias</span>
                <b>{brl(sum(list))}</b>
                <small>
                  {list.length} perfume(s) · {totalValue ? ((sum(list) / totalValue) * 100).toFixed(0) : 0}% do estoque
                </small>
              </button>
            );
          })}
          <button
            type="button"
            className={"insightCard tone-ok" + (threshold === 0 ? " active" : "")}
            onClick={() => setThreshold(0)}
          >
            <span>Giro do estoque (90 dias)</span>
            <b>{totalMl ? (totalSold90 / totalMl).toFixed(2).replace(".", ",") : "0"}x</b>
            <small>
              {formatInsightMl(totalSold90)} vendidos para {formatInsightMl(totalMl)} em estoque · ver todos
            </small>
          </button>
        </div>
      </div>
      <div className="panel">
        <div className="stockFilters insightFilters">
          <label>
            <Search />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar perfume ou marca" />
          </label>
          <SysSelect
            value={order}
            onChange={(event) => setOrder(event.target.value as "value" | "days" | "turnover")}
            aria-label="Ordem dos perfumes"
          >
            <option value="value">Mais dinheiro parado</option>
            <option value="days">Mais tempo sem venda</option>
            <option value="turnover">Menor giro</option>
          </SysSelect>
        </div>
        <p className="insightCount">
          {threshold ? `Sem venda há ${threshold}+ dias` : "Todos os perfumes em estoque"} ·{" "}
          {list.length} perfume(s) · {brl(sum(list))} parados
        </p>
        {!list.length ? (
          <p className="empty">Nenhum perfume nesta faixa. Bom sinal!</p>
        ) : (
          <div className="insightList">
            {list.map((row) => (
              <div key={row.product.id} className="insightRow">
                <div className="insightRowMain">
                  <b>
                    {row.product.brand} {row.product.name}
                    <em className={"insightTag " + tone(Number.isFinite(row.idleDays) ? row.idleDays : 999)}>
                      {Number.isFinite(row.idleDays) ? `${row.idleDays} dias` : "sem venda"}
                    </em>
                  </b>
                  <small>{idleLabel(row)}</small>
                </div>
                <div className="insightRowStat">
                  <span>Em estoque</span>
                  <b>{formatInsightMl(row.ml)}</b>
                </div>
                <div className="insightRowStat">
                  <span>Vendidos em 90 dias</span>
                  <b>{formatInsightMl(row.ml90)}</b>
                  <small>giro {row.turnover.toFixed(2).replace(".", ",")}x</small>
                </div>
                <div className="insightRowStat strong">
                  <span>Dinheiro parado</span>
                  <b>{brl(row.value)}</b>
                </div>
              </div>
            ))}
          </div>
        )}
        <small className="paybackNote">
          Dias parado: desde a última venda do perfume; se o frasco atual foi comprado depois dela,
          desde a compra do frasco. Giro: ml vendidos nos últimos 90 dias ÷ ml em estoque hoje.
          Dinheiro parado: ml em estoque × custo por ml.
        </small>
      </div>
    </div>
  );
}

type RestockRow = {
  product: P;
  ml: number;
  soldMl: number;
  perDay: number;
  daysLeft: number;
  endDate?: string;
  soldOut?: SoldOutInfo;
  /** Prioridade de recompra do perfume (qualquer registro com o mesmo nome). */
  priority?: P["restockPriority"];
};

type SoldOutCategory = "urgent" | "plausible" | "notRecommended";
type SoldOutInfo = {
  category: SoldOutCategory;
  manual: boolean;
  suggested: SoldOutCategory;
  totalMl: number;
  months: number;
  perMonth: number;
  bottles: number;
  score: number;
};
const SOLD_OUT_LABEL: Record<SoldOutCategory, { label: string; tone: string }> = {
  urgent: { label: "Comprar urgente", tone: "danger" },
  plausible: { label: "Compra plausível", tone: "warn" },
  notRecommended: { label: "Compra não recomendada", tone: "muted" },
};

/**
 * Prioridades de recompra informadas pelo fundador em 01/12/2026 para os perfumes
 * esgotados. Aplicadas uma única vez (restockPrioritySeed) e editáveis na tela.
 */
const FOUNDER_RESTOCK_SEED: [string, NonNullable<P["restockPriority"]>][] = [
  ["sospirovibrato", "urgent"],
  ["regent", "urgent"],
  ["elliur", "plausible"],
  ["thriller", "plausible"],
  ["powerfully", "plausible"],
  ["invictus", "plausible"],
  ["sexontherocks", "plausible"],
  ["allure", "plausible"],
  ["idole", "notRecommended"],
  ["effervescentsummer", "hidden"],
];
function seedRestockPriorities(products: P[]) {
  const key = (value: string) =>
    value
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  return products.map((product) => {
    if (product.restockPriority || product.stock > 0) return product;
    const name = key(`${product.brand} ${product.name}`);
    const match = FOUNDER_RESTOCK_SEED.find(([needle]) => name.includes(needle));
    return match ? { ...product, restockPriority: match[1] } : product;
  });
}

/**
 * Saída de cada perfume em todo o histórico: ml vendidos (todos os frascos, inclusive
 * vendas antigas) ÷ meses entre a primeira compra ou venda e a última venda (esgotado)
 * ou hoje. A nota pondera um pouco a quantidade de frascos já comprados.
 */
function productSalesProfiles(d: D, groups: PerfumeGroup[] = perfumeGroups(d)) {
  const now = today();
  const sales = new Map<number, { ml: number; first?: string; last?: string }>();
  d.sales.forEach((sale) => {
    if (sale.status === "cancelled" || !sale.date) return;
    const date = sale.date.slice(0, 10);
    sale.items.forEach((item) => {
      const entry = sales.get(item.productId) || { ml: 0 };
      entry.ml += Number(item.ml) || 0;
      if (!entry.first || date < entry.first) entry.first = date;
      if (!entry.last || date > entry.last) entry.last = date;
      sales.set(item.productId, entry);
    });
  });
  const firstPurchase = new Map<number, string>();
  d.purchases.forEach((purchase) => {
    const id = purchase.productId || purchase.perfumeProductId;
    if (!id || !purchase.date) return;
    const date = purchase.date.slice(0, 10);
    const current = firstPurchase.get(id);
    if (!current || date < current) firstPurchase.set(id, date);
  });
  // Uma nota por perfume (todos os registros com o mesmo nome juntos).
  const profiles = new Map<string, { totalMl: number; months: number; perMonth: number; bottles: number; score: number }>();
  groups.forEach((group) => {
    let ml = 0;
    const dates: string[] = [];
    let last: string | undefined;
    group.products.forEach((product) => {
      const entry = sales.get(product.id);
      if (entry?.ml) {
        ml += entry.ml;
        if (entry.first) dates.push(entry.first);
        if (entry.last && (!last || entry.last > last)) last = entry.last;
      }
      const purchased = firstPurchase.get(product.id);
      if (purchased) dates.push(purchased);
    });
    if (!ml) return;
    const start = dates.sort()[0];
    const end = group.stock <= 0 ? last : now;
    const months = Math.max(0.5, (daysSince(start, end) ?? 15) / 30);
    const perMonth = ml / months;
    const bottles = Math.max(1, ...group.products.map((product) => product.bottleNumber || 1));
    profiles.set(group.key, {
      totalMl: ml,
      months,
      perMonth,
      bottles,
      score: perMonth * (1 + 0.15 * (bottles - 1)),
    });
  });
  return profiles;
}

/** Prioridade definida para o perfume (qualquer registro com o mesmo nome). */
function groupPriority(group: PerfumeGroup) {
  return group.representative.restockPriority || group.products.find((product) => product.restockPriority)?.restockPriority;
}

const median = (values: number[]) => {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * Limites da sugestão automática, aprendidos com as prioridades definidas pelo
 * fundador: o corte fica entre as notas típicas de cada grupo. Sem exemplos de um
 * grupo, usa a mediana da loja (25% acima = urgente; 40% abaixo = não recomendada).
 */
function restockThresholds(perfumes: PerfumeGroup[], profiles: ReturnType<typeof productSalesProfiles>) {
  const groups: Record<SoldOutCategory, number[]> = { urgent: [], plausible: [], notRecommended: [] };
  perfumes.forEach((perfume) => {
    const priority = groupPriority(perfume);
    const profile = profiles.get(perfume.key);
    if (!profile || !priority || priority === "hidden") return;
    groups[priority].push(profile.score);
  });
  const store = median([...profiles.values()].map((profile) => profile.score)) || 0;
  const mUrgent = median(groups.urgent);
  const mPlausible = median(groups.plausible) ?? store;
  const mNot = median(groups.notRecommended);
  const between = (a: number, b: number) => (a > 0 && b > 0 ? Math.sqrt(a * b) : (a + b) / 2);
  return {
    urgent: mUrgent !== undefined && mUrgent > mPlausible ? between(mUrgent, mPlausible) : mPlausible * 1.25,
    plausible: mNot !== undefined && mNot < mPlausible ? between(mPlausible, mNot) : mPlausible * 0.6,
    learned: Boolean(groups.urgent.length || groups.plausible.length || groups.notRecommended.length),
  };
}

function restockRows(d: D, windowDays: 30 | 60 | 90) {
  const movement = productMovement(d);
  const groups = perfumeGroups(d);
  const profiles = productSalesProfiles(d, groups);
  const limits = restockThresholds(groups, profiles);
  const windowKey = `ml${windowDays}` as "ml30" | "ml60" | "ml90";
  return groups
    .filter((group) => {
      const sold = groupMovement(group, movement)[windowKey];
      // Esgotados entram quando já tiveram alguma venda (para decidir a recompra).
      return group.stock > 0 || sold > 0 || profiles.has(group.key);
    })
    .map<RestockRow>((group) => {
      const product = group.representative;
      const soldMl = groupMovement(group, movement)[windowKey];
      const ml = group.stock;
      const perDay = soldMl / windowDays;
      const daysLeft = ml <= 0 ? 0 : perDay > 0 ? ml / perDay : Number.POSITIVE_INFINITY;
      const profile = profiles.get(group.key);
      const score = profile?.score ?? perDay * 30;
      const suggested: SoldOutCategory =
        score >= limits.urgent ? "urgent" : score >= limits.plausible ? "plausible" : "notRecommended";
      const priority = groupPriority(group);
      const manual = priority && priority !== "hidden" ? priority : undefined;
      return {
        product,
        priority,
        ml,
        soldMl,
        perDay,
        daysLeft,
        endDate: Number.isFinite(daysLeft) && ml > 0 ? addDaysISO(daysLeft) : undefined,
        soldOut:
          ml <= 0
            ? {
                category: manual || suggested,
                manual: Boolean(manual),
                suggested,
                totalMl: profile?.totalMl ?? soldMl,
                months: profile?.months ?? windowDays / 30,
                perMonth: profile?.perMonth ?? perDay * 30,
                bottles: profile?.bottles ?? Math.max(1, product.bottleNumber || 1),
                score,
              }
            : undefined,
      };
    });
}

function RestockForecast({ d, set }: { d: D; set: any }) {
  const [windowDays, setWindowDays] = useState<30 | 60 | 90>(60);
  const [filter, setFilter] = useState<"all" | "15" | "30" | "soldout" | "still">("all");
  const [query, setQuery] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const allRows = useMemo(() => restockRows(d, windowDays), [d, windowDays]);
  const hiddenCount = allRows.filter((row) => row.priority === "hidden").length;
  const rows = allRows.filter((row) => showHidden || row.priority !== "hidden");
  const soldOut = rows.filter((row) => row.ml <= 0);
  function setPriority(product: P, value: string) {
    set((current: D) => ({
      ...current,
      // Vale para todos os registros do mesmo perfume (frasco antigo e novo).
      products: current.products.map((item) =>
        normalizeSearch(productDisplayName(item)) === normalizeSearch(productDisplayName(product))
          ? {
              ...item,
              restockPriority:
                value === "auto" ? undefined : (value as NonNullable<P["restockPriority"]>),
            }
          : item,
      ),
    }));
  }
  const soldOutUrgent = soldOut.filter((row) => row.soldOut?.category === "urgent").length;
  const inStock = rows.filter((row) => row.ml > 0);
  const within = (days: number) => inStock.filter((row) => row.daysLeft <= days);
  const still = inStock.filter((row) => !Number.isFinite(row.daysLeft));
  const search = normalizeSearch(query);
  const scope =
    filter === "15" ? within(15) : filter === "30" ? within(30) : filter === "soldout" ? soldOut : filter === "still" ? still : inStock;
  const list = scope
    .filter((row) => !search || normalizeSearch(`${row.product.brand} ${row.product.name}`).includes(search))
    .sort((a, b) => {
      if (filter === "soldout") {
        const rank = { urgent: 0, plausible: 1, notRecommended: 2 };
        return (
          rank[a.soldOut?.category || "notRecommended"] - rank[b.soldOut?.category || "notRecommended"] ||
          (b.soldOut?.score || 0) - (a.soldOut?.score || 0)
        );
      }
      return a.daysLeft - b.daysLeft || b.perDay - a.perDay;
    });
  const status = (row: RestockRow) =>
    row.ml <= 0
      ? SOLD_OUT_LABEL[row.soldOut?.category || "plausible"]
      : !Number.isFinite(row.daysLeft)
        ? { tone: "muted", label: "Sem vendas no período" }
        : row.daysLeft <= 15
          ? { tone: "danger", label: "Repor agora" }
          : row.daysLeft <= 30
            ? { tone: "warn", label: "Planejar compra" }
            : { tone: "ok", label: "Tranquilo" };
  const perMonth = (row: RestockRow) => formatInsightMl(row.perDay * 30);
  const chips: { id: typeof filter; label: string; count: number; tone: string }[] = [
    { id: "15", label: "Acabam em até 15 dias", count: within(15).length, tone: "danger" },
    { id: "30", label: "Acabam em até 30 dias", count: within(30).length, tone: "warn" },
    { id: "soldout", label: "Esgotados com saída", count: soldOut.length, tone: "gold" },
    { id: "still", label: "Sem vendas no período", count: still.length, tone: "ok" },
  ];
  return (
    <div className="insightPage">
      <div className="panel">
        <div className="panelHeading">
          <div>
            <span className="eyebrow">Planejamento de compra</span>
            <h2>Previsão de reposição</h2>
            <p>
              Pelo ritmo de venda de cada perfume, em quantos dias o frasco acaba. Ajuda a planejar a
              próxima compra.
            </p>
          </div>
          <CalendarDays />
        </div>
        <div className="insightCards">
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={"insightCard tone-" + chip.tone + (filter === chip.id ? " active" : "")}
              onClick={() => setFilter(filter === chip.id ? "all" : chip.id)}
            >
              <span>{chip.label}</span>
              <b>{chip.count}</b>
              <small>
                {filter === chip.id
                  ? "Clique para ver todos"
                  : chip.id === "soldout" && soldOutUrgent
                    ? `${soldOutUrgent} para comprar urgente`
                    : "perfume(s)"}
              </small>
            </button>
          ))}
        </div>
      </div>
      <div className="panel">
        <div className="stockFilters insightFilters">
          <label>
            <Search />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar perfume ou marca" />
          </label>
          <SysSelect
            value={String(windowDays)}
            onChange={(event) => setWindowDays(Number(event.target.value) as 30 | 60 | 90)}
            aria-label="Base do ritmo de venda"
          >
            <option value="30">Ritmo dos últimos 30 dias</option>
            <option value="60">Ritmo dos últimos 60 dias</option>
            <option value="90">Ritmo dos últimos 90 dias</option>
          </SysSelect>
          {filter !== "all" ? (
            <button type="button" className="stockApcFilter active" onClick={() => setFilter("all")}>
              <X /> Limpar filtro
            </button>
          ) : null}
        </div>
        <p className="insightCount">
          {filter === "all" ? "Perfumes em estoque" : chips.find((chip) => chip.id === filter)?.label} ·{" "}
          {list.length} perfume(s)
        </p>
        {!list.length ? (
          <p className="empty">Nenhum perfume nesta visão.</p>
        ) : (
          <div className="insightList">
            {list.map((row) => {
              const info = status(row);
              const cover = Number.isFinite(row.daysLeft) ? Math.min(100, (row.daysLeft / 90) * 100) : 100;
              return (
                <div key={row.product.id} className="insightRow">
                  <div className="insightRowMain">
                    <b>
                      {row.product.brand} {row.product.name}
                      <em className={"insightTag " + info.tone}>{info.label}</em>
                    </b>
                    <small>
                      {row.soldOut ? (
                        <>
                          {row.soldOut.bottles} frasco(s) comprado(s) · vendeu {formatInsightMl(row.soldOut.totalMl)} em{" "}
                          {row.soldOut.months < 1
                            ? `${Math.round(row.soldOut.months * 30)} dias`
                            : `${row.soldOut.months.toFixed(1).replace(".", ",")} meses`}{" "}
                          (≈ {formatInsightMl(row.soldOut.perMonth)}/mês) ·{" "}
                          {row.soldOut.manual
                            ? `prioridade definida por você (a sugestão automática seria ${SOLD_OUT_LABEL[row.soldOut.suggested].label.toLowerCase()})`
                            : "sugestão automática"}
                        </>
                      ) : (
                        <>
                          Frasco nº {row.product.bottleNumber || 1} · vende ~{perMonth(row)} por mês (
                          {formatInsightMl(row.soldMl)} em {windowDays} dias)
                        </>
                      )}
                    </small>
                    {row.ml > 0 ? (
                      <div className={"restockTrack " + info.tone}>
                        <i style={{ width: `${Math.max(3, cover)}%` }} />
                      </div>
                    ) : null}
                  </div>
                  {row.ml <= 0 ? (
                    <div className="insightRowStat restockPriorityPick">
                      <span>Prioridade de recompra</span>
                      <SysSelect
                        value={row.priority || "auto"}
                        onChange={(event) => setPriority(row.product, event.target.value)}
                        aria-label={`Prioridade de recompra de ${row.product.name}`}
                      >
                        <option value="auto">Automática ({SOLD_OUT_LABEL[row.soldOut?.suggested || "plausible"].label})</option>
                        <option value="urgent">Comprar urgente</option>
                        <option value="plausible">Compra plausível</option>
                        <option value="notRecommended">Compra não recomendada</option>
                        <option value="hidden">Não mostrar na reposição</option>
                      </SysSelect>
                    </div>
                  ) : (
                    <div className="insightRowStat">
                      <span>Em estoque</span>
                      <b>{formatInsightMl(row.ml)}</b>
                    </div>
                  )}
                  <div className="insightRowStat strong">
                    <span>{row.ml > 0 ? "Acaba em" : "Reposição"}</span>
                    <b>
                      {row.ml <= 0
                        ? "Já esgotou"
                        : Number.isFinite(row.daysLeft)
                          ? `~${Math.max(1, Math.round(row.daysLeft))} dia(s)`
                          : "Sem previsão"}
                    </b>
                    {row.endDate ? <small>por volta de {shortDateBR(row.endDate)}</small> : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <small className="paybackNote">
          Ritmo: ml vendidos (vendas não canceladas, incluindo brindes) no período escolhido ÷ dias
          do período. Previsão: ml em estoque ÷ ritmo diário. A barra mostra a cobertura em relação
          a 90 dias. Esgotados: a sugestão usa a saída do perfume em todo o histórico (ml vendidos
          desde a primeira compra ou venda até a última venda, com um peso extra para quem já teve
          vários frascos) e aprende os cortes com as prioridades que você define: quanto mais
          perfumes você classificar, mais a sugestão se parece com o seu julgamento.
        </small>
        {hiddenCount ? (
          <button type="button" className="linkButton restockHiddenToggle" onClick={() => setShowHidden((value) => !value)}>
            {showHidden ? "Esconder" : "Mostrar"} {hiddenCount} perfume(s) fora da reposição
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ─── Novos informativos: sazonalidade, tamanhos de decante e descontos ───────

const MONTH_NAMES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const MONTH_FULL = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];
const WEEKDAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

// Mesmas vendas que entram no faturamento do sistema: sem canceladas, brindes e
// vendas antigas sem itens (cadastradas só para controlar valores a receber).
const revenueSales = (sales: V[]) =>
  sales.filter((sale) => sale.status !== "cancelled" && !isNoCost(sale) && !isHistoricalSale(sale) && sale.date);

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number) {
  const first = new Date(year, month, 1);
  const offset = (weekday - first.getDay() + 7) % 7;
  return new Date(year, month, 1 + offset + (nth - 1) * 7);
}
function lastWeekdayOfMonth(year: number, month: number, weekday: number) {
  const last = new Date(year, month + 1, 0);
  const offset = (last.getDay() - weekday + 7) % 7;
  return new Date(year, month, last.getDate() - offset);
}
/** Datas comerciais fortes no Brasil, para o ano informado. */
function commercialDates(year: number) {
  return [
    { name: "Dia do Consumidor", date: new Date(year, 2, 15) },
    { name: "Dia das Mães", date: nthWeekdayOfMonth(year, 4, 0, 2) },
    { name: "Dia dos Namorados", date: new Date(year, 5, 12) },
    { name: "Dia dos Pais", date: nthWeekdayOfMonth(year, 7, 0, 2) },
    { name: "Dia do Cliente", date: new Date(year, 8, 15) },
    { name: "Black Friday", date: lastWeekdayOfMonth(year, 10, 5) },
    { name: "Natal", date: new Date(year, 11, 25) },
  ];
}

function InsightBars({
  rows,
  highlight,
}: {
  rows: { label: string; value: number; detail: string }[];
  highlight?: string;
}) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div className="insightBars">
      {rows.map((row) => (
        <div key={row.label} className={"insightBarRow" + (row.label === highlight ? " best" : "")}>
          <span>{row.label}</span>
          <div className="insightBarTrack">
            <i style={{ width: `${row.value > 0 ? Math.max(2, (row.value / max) * 100) : 0}%` }} />
          </div>
          <small>{row.detail}</small>
        </div>
      ))}
    </div>
  );
}

function seasonalityData(d: D, scope: "12m" | "all") {
  const cutoff = (() => {
    const date = new Date(`${today()}T12:00:00`);
    date.setMonth(date.getMonth() - 12);
    return date.toISOString().slice(0, 10);
  })();
  const sales = revenueSales(d.sales).filter((sale) => scope === "all" || sale.date >= cutoff);
  const months = MONTH_NAMES.map(() => ({ revenue: 0, orders: 0, years: new Set<string>() }));
  const weekdays = WEEKDAY_NAMES.map(() => ({ revenue: 0, orders: 0 }));
  sales.forEach((sale) => {
    const date = new Date(`${sale.date.slice(0, 10)}T12:00:00`);
    if (Number.isNaN(date.getTime())) return;
    const month = months[date.getMonth()];
    month.revenue += sale.total;
    month.orders += 1;
    month.years.add(sale.date.slice(0, 4));
    weekdays[date.getDay()].revenue += sale.total;
    weekdays[date.getDay()].orders += 1;
  });
  const bestMonth = months.reduce((best, item, index) => (item.revenue > months[best].revenue ? index : best), 0);
  const bestWeekday = weekdays.reduce((best, item, index) => (item.revenue > weekdays[best].revenue ? index : best), 0);
  return { sales, months, weekdays, bestMonth, bestWeekday };
}

function SeasonalityInsight({ d }: { d: D }) {
  const [scope, setScope] = useState<"12m" | "all">("all");
  const [metric, setMetric] = useState<"revenue" | "orders">("revenue");
  const data = useMemo(() => seasonalityData(d, scope), [d, scope]);
  const total = data.sales.reduce((sum, sale) => sum + sale.total, 0);
  const monthRows = data.months.map((month, index) => ({
    label: MONTH_NAMES[index],
    value: metric === "revenue" ? month.revenue : month.orders,
    detail:
      metric === "revenue"
        ? `${brl(month.revenue)}${month.years.size > 1 ? ` · ${month.years.size} anos` : ""}`
        : `${month.orders} pedido(s)`,
  }));
  const weekdayRows = data.weekdays.map((day, index) => ({
    label: WEEKDAY_NAMES[index],
    value: metric === "revenue" ? day.revenue : day.orders,
    detail:
      metric === "revenue"
        ? `${brl(day.revenue)} · ticket ${brl(day.orders ? day.revenue / day.orders : 0)}`
        : `${day.orders} pedido(s)`,
  }));
  const best = (rows: { label: string; value: number }[]) =>
    rows.reduce((top, row) => (row.value > top.value ? row : top), rows[0]);
  const now = new Date(`${today()}T12:00:00`);
  const upcoming = [...commercialDates(now.getFullYear()), ...commercialDates(now.getFullYear() + 1)]
    .filter((item) => item.date >= new Date(now.getFullYear(), now.getMonth(), now.getDate()))
    .slice(0, 4);
  const monthAverage = data.months.reduce((sum, month) => sum + month.revenue, 0) / 12;
  return (
    <div className="insightPage">
      <div className="panel">
        <div className="panelHeading">
          <div>
            <span className="eyebrow">Sazonalidade</span>
            <h2>Quando a DAF mais vende</h2>
            <p>Meses e dias da semana mais fortes, para planejar compras e promoções.</p>
          </div>
          <CalendarDays />
        </div>
        <div className="insightCards">
          <div className="insightCard tone-gold static">
            <span>Melhor mês</span>
            <b>{MONTH_FULL[data.bestMonth].replace(/^./, (c) => c.toUpperCase())}</b>
            <small>{brl(data.months[data.bestMonth].revenue)} · {data.months[data.bestMonth].orders} pedido(s)</small>
          </div>
          <div className="insightCard tone-ok static">
            <span>Melhor dia da semana</span>
            <b>{WEEKDAY_NAMES[data.bestWeekday]}</b>
            <small>
              {total ? ((data.weekdays[data.bestWeekday].revenue / total) * 100).toFixed(0) : 0}% do faturamento
            </small>
          </div>
          <div className="insightCard tone-warn static">
            <span>Dia mais fraco</span>
            <b>{best(weekdayRows.map((row) => ({ ...row, value: -row.value }))).label}</b>
            <small>bom dia para ação de reativação ou cupom</small>
          </div>
          <div className="insightCard static">
            <span>Base analisada</span>
            <b>{data.sales.length} pedido(s)</b>
            <small>{brl(total)} · {scope === "all" ? "todo o histórico" : "últimos 12 meses"}</small>
          </div>
        </div>
      </div>
      <div className="panel">
        <div className="insightToolbar">
          <div className="segmented">
            <button className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>Todo o histórico</button>
            <button className={scope === "12m" ? "active" : ""} onClick={() => setScope("12m")}>Últimos 12 meses</button>
          </div>
          <div className="segmented">
            <button className={metric === "revenue" ? "active" : ""} onClick={() => setMetric("revenue")}>Faturamento</button>
            <button className={metric === "orders" ? "active" : ""} onClick={() => setMetric("orders")}>Pedidos</button>
          </div>
        </div>
        <div className="insightTwoColumns">
          <div>
            <h3>Por mês do ano</h3>
            <InsightBars rows={monthRows} highlight={best(monthRows).label} />
          </div>
          <div>
            <h3>Por dia da semana</h3>
            <InsightBars rows={weekdayRows} highlight={best(weekdayRows).label} />
          </div>
        </div>
      </div>
      <div className="panel">
        <h3 className="insightSubtitle">Próximas datas comerciais</h3>
        <div className="insightList">
          {upcoming.map((item) => {
            const month = data.months[item.date.getMonth()];
            const days = Math.round((item.date.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / DAY_MS);
            const strong = monthAverage > 0 && month.revenue > monthAverage * 1.1;
            return (
              <div key={item.name + item.date.toISOString()} className="insightRow">
                <div className="insightRowMain">
                  <b>
                    {item.name}
                    <em className={"insightTag " + (days <= 30 ? "danger" : "gold")}>
                      {days === 0 ? "hoje" : `em ${days} dia(s)`}
                    </em>
                  </b>
                  <small>
                    {item.date.toLocaleDateString("pt-BR")} · {MONTH_FULL[item.date.getMonth()]} costuma faturar{" "}
                    {brl(month.revenue / Math.max(1, month.years.size))}
                    {monthAverage > 0
                      ? strong
                        ? " (acima da média: reforce estoque dos best-sellers)"
                        : " (abaixo da média: bom momento para promoção)"
                      : ""}
                  </small>
                </div>
                <div className="insightRowStat">
                  <span>Comprar estoque até</span>
                  <b>{new Date(item.date.getTime() - 20 * DAY_MS).toLocaleDateString("pt-BR")}</b>
                  <small>~20 dias antes</small>
                </div>
              </div>
            );
          })}
        </div>
        <small className="paybackNote">
          Considera as mesmas vendas do faturamento (sem canceladas, brindes e vendas antigas
          cadastradas só para controle de valores a receber), incluindo marketplaces. Em "Todo o
          histórico", meses que aparecem em mais de um ano somam os anos. Na lista de datas, o valor
          do mês é a média por ano.
        </small>
      </div>
    </div>
  );
}

/** Preço de tabela do item no frasco em que foi vendido (ou no frasco atual). */
function tablePriceFor(item: L, d: D) {
  const product = d.products.find((p) => p.id === item.productId);
  if (!product?.bottlePrices) return undefined;
  const table =
    product.bottlePrices[String(item.bottleNumber || product.bottleNumber || 1)] ||
    product.bottlePrices[String(product.bottleNumber || 1)];
  const value = item.isApc ? table?.apc : table?.decants?.[String(item.ml)];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function decantSizeRows(d: D, sales: V[]) {
  const groups = new Map<string, { key: string; order: number; items: number; ml: number; revenue: number; cost: number; estimated: number }>();
  revenueSales(sales).forEach((sale) => {
    const shares = saleItemRevenues(sale, d);
    const allPriced = sale.items.every((item) => Number.isFinite(item.unitPrice) || tablePriceFor(item, d) !== undefined);
    sale.items.forEach((item, index) => {
      const ml = Number(item.ml) || 0;
      const key = item.isApc ? "APC" : `${ml.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ml`;
      const product = d.products.find((p) => p.id === item.productId);
      const group = groups.get(key) || {
        key,
        order: item.isApc ? 10_000 : ml,
        items: 0,
        ml: 0,
        revenue: 0,
        cost: 0,
        estimated: 0,
      };
      group.items += 1;
      group.ml += ml;
      group.revenue += shares[index];
      group.cost += ml * Number(item.unitCost ?? product?.cost ?? 0);
      if (!allPriced && sale.items.length > 1) group.estimated += 1;
      groups.set(key, group);
    });
  });
  return [...groups.values()]
    .map((group) => ({
      ...group,
      profit: group.revenue - group.cost,
      margin: group.revenue ? ((group.revenue - group.cost) / group.revenue) * 100 : 0,
      profitPerMl: group.ml ? (group.revenue - group.cost) / group.ml : 0,
    }))
    .sort((a, b) => a.order - b.order);
}

function DecantSizeInsight({ d, sales, periodLabel }: { d: D; sales: V[]; periodLabel: string }) {
  const rows = useMemo(() => decantSizeRows(d, sales), [d, sales]);
  const totalRevenue = rows.reduce((sum, row) => sum + row.revenue, 0);
  const totalItems = rows.reduce((sum, row) => sum + row.items, 0);
  const pick = (score: (row: (typeof rows)[number]) => number) =>
    rows.length ? rows.reduce((top, row) => (score(row) > score(top) ? row : top), rows[0]) : undefined;
  const byValue = pick((row) => row.revenue);
  const byQty = pick((row) => row.items);
  const byProfitMl = pick((row) => row.profitPerMl);
  const estimated = rows.reduce((sum, row) => sum + row.estimated, 0);
  const pct = (value: number, total: number) => (total ? `${((value / total) * 100).toFixed(0)}%` : "0%");
  return (
    <div className="insightPage">
      <div className="panel">
        <div className="panelHeading">
          <div>
            <span className="eyebrow">Tamanhos de decante</span>
            <h2>Qual fração mais vende</h2>
            <p>Valor, quantidade e lucro de cada tamanho em {periodLabel}.</p>
          </div>
          <SlidersHorizontal />
        </div>
        {!rows.length ? (
          <p className="empty">Nenhuma venda no período.</p>
        ) : (
          <div className="insightCards">
            <div className="insightCard tone-gold static">
              <span>Mais vende em valor</span>
              <b>{byValue?.key}</b>
              <small>{brl(byValue?.revenue || 0)} · {pct(byValue?.revenue || 0, totalRevenue)} do faturamento</small>
            </div>
            <div className="insightCard tone-ok static">
              <span>Mais vende em quantidade</span>
              <b>{byQty?.key}</b>
              <small>{byQty?.items} item(ns) · {pct(byQty?.items || 0, totalItems)} dos itens</small>
            </div>
            <div className="insightCard tone-warn static">
              <span>Maior lucro por ml</span>
              <b>{byProfitMl?.key}</b>
              <small>{brl(byProfitMl?.profitPerMl || 0)} por ml · margem {byProfitMl?.margin.toFixed(0)}%</small>
            </div>
            <div className="insightCard static">
              <span>Itens vendidos</span>
              <b>{totalItems}</b>
              <small>{brl(totalRevenue)} em {rows.length} tamanho(s)</small>
            </div>
          </div>
        )}
      </div>
      {rows.length ? (
        <div className="panel">
          <div className="insightList">
            {rows.map((row) => (
              <div key={row.key} className="insightRow sizeRow">
                <div className="insightRowMain">
                  <b>
                    {row.key}
                    {row === byValue ? <em className="insightTag gold">mais vende em valor</em> : null}
                    {row === byQty ? <em className="insightTag ok">mais vende em quantidade</em> : null}
                  </b>
                  <div className="sizeShares">
                    <span>
                      Valor <i style={{ width: `${totalRevenue ? (row.revenue / totalRevenue) * 100 : 0}%` }} />
                      <small>{pct(row.revenue, totalRevenue)}</small>
                    </span>
                    <span>
                      Quantidade <i className="qty" style={{ width: `${totalItems ? (row.items / totalItems) * 100 : 0}%` }} />
                      <small>{pct(row.items, totalItems)}</small>
                    </span>
                  </div>
                </div>
                <div className="insightRowStat">
                  <span>Vendido</span>
                  <b>{brl(row.revenue)}</b>
                  <small>{row.items} item(ns) · {formatInsightMl(row.ml)}</small>
                </div>
                <div className="insightRowStat">
                  <span>Lucro</span>
                  <b>{brl(row.profit)}</b>
                  <small>margem {row.margin.toFixed(0)}%</small>
                </div>
                <div className="insightRowStat strong">
                  <span>Lucro por ml</span>
                  <b>{brl(row.profitPerMl)}</b>
                </div>
              </div>
            ))}
          </div>
          <small className="paybackNote">
            Valor de cada item: o total do pedido dividido pelo preço de cada item (preço do CRM ou
            tabela do frasco). Custo: ml × custo por ml do frasco. Sem brindes e vendas canceladas.
            {estimated
              ? ` ${estimated} item(ns) estavam em pedidos com perfume sem preço de tabela; nesses, a divisão segue o custo e a margem fica igual entre os itens do pedido.`
              : ""}
          </small>
        </div>
      ) : null}
    </div>
  );
}

type DiscountLine = {
  sale: V;
  item: L;
  table: number;
  sold: number;
  discount: number;
  cost: number;
  reason: string;
};

/**
 * Desconto de cada item = preço de tabela − valor vendido. Só entram vendas diretas em
 * que todos os itens têm preço de tabela; o total do pedido é dividido pelos itens
 * proporcionalmente à tabela.
 */
function discountLines(d: D, sales: V[]) {
  const lines: DiscountLine[] = [];
  let unpriced = 0;
  revenueSales(sales)
    .filter((sale) => !isMarketplaceSale(sale))
    .forEach((sale) => {
      const tables = sale.items.map((item) => tablePriceFor(item, d));
      if (tables.some((value) => value === undefined)) {
        unpriced += 1;
        return;
      }
      const tableTotal = (tables as number[]).reduce((sum, value) => sum + value, 0);
      if (!tableTotal) return;
      const reason =
        sale.discount?.reason?.trim() ||
        sale.discountReason?.trim() ||
        "Sem motivo registrado";
      sale.items.forEach((item, index) => {
        const table = tables[index] as number;
        const sold = (sale.total * table) / tableTotal;
        const product = d.products.find((p) => p.id === item.productId);
        lines.push({
          sale,
          item,
          table,
          sold,
          discount: Math.max(0, table - sold),
          cost: (Number(item.ml) || 0) * Number(item.unitCost ?? product?.cost ?? 0),
          reason,
        });
      });
    });
  return { lines, unpriced };
}

function DiscountInsight({ d, sales, periodLabel }: { d: D; sales: V[]; periodLabel: string }) {
  const [group, setGroup] = useState<"perfume" | "reason">("perfume");
  const period = useMemo(() => discountLines(d, sales), [d, sales]);
  const monthly = useMemo(() => {
    const start = new Date(`${today()}T12:00:00`);
    start.setDate(1);
    start.setMonth(start.getMonth() - 11);
    const from = start.toISOString().slice(0, 10);
    const { lines } = discountLines(d, d.sales.filter((sale) => sale.date >= from));
    const map = new Map<string, { table: number; discount: number }>();
    for (let index = 0; index < 12; index++) {
      const date = new Date(start);
      date.setMonth(start.getMonth() + index);
      map.set(date.toISOString().slice(0, 7), { table: 0, discount: 0 });
    }
    lines.forEach((line) => {
      const entry = map.get(line.sale.date.slice(0, 7));
      if (!entry) return;
      entry.table += line.table;
      entry.discount += line.discount;
    });
    return [...map.entries()].map(([month, value]) => ({
      label: `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]}/${month.slice(2, 4)}`,
      value: value.discount,
      detail: `${brl(value.discount)} · ${value.table ? ((value.discount / value.table) * 100).toFixed(1).replace(".", ",") : "0"}% da tabela`,
    }));
  }, [d]);
  const lines = period.lines;
  const table = lines.reduce((sum, line) => sum + line.table, 0);
  const sold = lines.reduce((sum, line) => sum + line.sold, 0);
  const discount = lines.reduce((sum, line) => sum + line.discount, 0);
  const cost = lines.reduce((sum, line) => sum + line.cost, 0);
  const marginAtTable = table ? ((table - cost) / table) * 100 : 0;
  const marginSold = sold ? ((sold - cost) / sold) * 100 : 0;
  const discountedOrders = new Set(lines.filter((line) => line.discount > 0.01).map((line) => line.sale.id)).size;
  const orders = new Set(lines.map((line) => line.sale.id)).size;
  type DiscountGroup = { key: string; discount: number; table: number; items: number; orders: Set<number> };
  const groupMap = new Map<string, DiscountGroup>();
  lines
    .filter((line) => line.discount > 0.01)
    .forEach((line) => {
      const product = d.products.find((p) => p.id === line.item.productId);
      const key =
        group === "perfume" ? (product ? `${product.brand} ${product.name}` : "Perfume removido") : line.reason;
      const entry = groupMap.get(key) || { key, discount: 0, table: 0, items: 0, orders: new Set<number>() };
      entry.discount += line.discount;
      entry.table += line.table;
      entry.items += 1;
      entry.orders.add(line.sale.id);
      groupMap.set(key, entry);
    });
  const grouped = [...groupMap.values()].sort((a, b) => b.discount - a.discount);
  return (
    <div className="insightPage">
      <div className="panel">
        <div className="panelHeading">
          <div>
            <span className="eyebrow">Descontos</span>
            <h2>Quanto os descontos custaram</h2>
            <p>Diferença entre o preço de tabela e o valor vendido em {periodLabel}.</p>
          </div>
          <Tag />
        </div>
        <div className="insightCards">
          <div className="insightCard tone-danger static">
            <span>Total dado em desconto</span>
            <b>{brl(discount)}</b>
            <small>{table ? ((discount / table) * 100).toFixed(1).replace(".", ",") : "0"}% do valor de tabela</small>
          </div>
          <div className="insightCard tone-warn static">
            <span>Margem perdida</span>
            <b>{(marginAtTable - marginSold).toFixed(1).replace(".", ",")} p.p.</b>
            <small>
              de {marginAtTable.toFixed(0)}% (tabela) para {marginSold.toFixed(0)}% (vendido)
            </small>
          </div>
          <div className="insightCard static">
            <span>Pedidos com desconto</span>
            <b>{discountedOrders} de {orders}</b>
            <small>vendas diretas com preço de tabela</small>
          </div>
          <div className="insightCard tone-ok static">
            <span>Vendido × tabela</span>
            <b>{brl(sold)}</b>
            <small>tabela: {brl(table)}</small>
          </div>
        </div>
      </div>
      <div className="panel">
        <h3 className="insightSubtitle">Desconto por mês (últimos 12 meses)</h3>
        <InsightBars rows={monthly} />
      </div>
      <div className="panel">
        <div className="insightToolbar">
          <h3 className="insightSubtitle">Onde o desconto foi dado · {periodLabel}</h3>
          <div className="segmented">
            <button className={group === "perfume" ? "active" : ""} onClick={() => setGroup("perfume")}>Por perfume</button>
            <button className={group === "reason" ? "active" : ""} onClick={() => setGroup("reason")}>Por motivo</button>
          </div>
        </div>
        {!grouped.length ? (
          <p className="empty">Nenhum desconto no período.</p>
        ) : (
          <div className="insightList">
            {grouped.map((entry) => (
              <div key={entry.key} className="insightRow">
                <div className="insightRowMain">
                  <b>{entry.key}</b>
                  <small>
                    {entry.items} item(ns) em {entry.orders.size} pedido(s) · {((entry.discount / entry.table) * 100).toFixed(0)}% abaixo da tabela
                  </small>
                </div>
                <div className="insightRowStat">
                  <span>Tabela</span>
                  <b>{brl(entry.table)}</b>
                </div>
                <div className="insightRowStat strong">
                  <span>Desconto (lucro perdido)</span>
                  <b className="danger">{brl(entry.discount)}</b>
                  <small>{discount ? ((entry.discount / discount) * 100).toFixed(0) : 0}% do total</small>
                </div>
              </div>
            ))}
          </div>
        )}
        <small className="paybackNote">
          Desconto = preço de tabela do frasco (cadastrado no Dashboard) − valor vendido. Cada real de
          desconto sai direto do lucro. Entram só vendas diretas em que todos os perfumes têm preço de
          tabela
          {period.unpriced ? ` (${period.unpriced} pedido(s) do período ficaram de fora por falta de preço)` : ""}.
          O motivo vem do pedido do CRM ou do campo "Motivo do desconto" da venda.
        </small>
      </div>
    </div>
  );
}

// ─── Clientes VIP e clientes sumidos ─────────────────────────────────────────

type ClientStats = {
  client: C;
  orders: number;
  total: number;
  first: string;
  last: string;
  idleDays: number;
  ticket: number;
  intervalDays?: number;
};

function clientStatsList(d: D) {
  const map = new Map<number, { orders: number; total: number; dates: string[] }>();
  d.sales.forEach((sale) => {
    if (sale.status === "cancelled" || isMarketplaceSale(sale) || !sale.clientId || !sale.date) return;
    const entry = map.get(sale.clientId) || { orders: 0, total: 0, dates: [] };
    entry.orders += 1;
    entry.total += isNoCost(sale) ? 0 : sale.total;
    entry.dates.push(sale.date.slice(0, 10));
    map.set(sale.clientId, entry);
  });
  const list: ClientStats[] = [];
  map.forEach((entry, clientId) => {
    const client = d.clients.find((item) => item.id === clientId);
    if (!client) return;
    const dates = [...new Set(entry.dates)].sort();
    const first = dates[0];
    const last = dates[dates.length - 1];
    list.push({
      client,
      orders: entry.orders,
      total: entry.total,
      first,
      last,
      idleDays: daysSince(last) ?? 0,
      ticket: entry.orders ? entry.total / entry.orders : 0,
      intervalDays: dates.length > 1 ? (daysSince(first, last) ?? 0) / (dates.length - 1) : undefined,
    });
  });
  return list;
}

/** Número no formato do WhatsApp (55 + DDD sem zero + número). */
function whatsappNumber(phone?: string) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && digits.length >= 12) digits = digits.slice(2);
  digits = digits.replace(/^0+/, "");
  if (digits.length < 10 || digits.length > 11) return "";
  return `55${digits}`;
}

const DEFAULT_REACTIVATION_MESSAGE =
  "Oi, {nome}! Tudo bem? Aqui é da DAF Splits. Faz um tempinho que você não leva seus decants e chegaram novidades que acho que você vai gostar. Quer que eu te mande as opções?";

function ClientInsightsDialog({ d, close }: { d: D; close: () => void }) {
  const [tab, setTab] = useState<"vip" | "idle">("vip");
  const [idleDays, setIdleDays] = useState("60");
  const [minOrders, setMinOrders] = useState("2");
  const [message, setMessage] = useState(DEFAULT_REACTIVATION_MESSAGE);
  const [copied, setCopied] = useState("");
  const stats = useMemo(() => clientStatsList(d), [d]);
  const vip = [...stats].sort((a, b) => b.total - a.total || b.orders - a.orders).slice(0, 25);
  const vipTotal = stats.reduce((sum, item) => sum + item.total, 0);
  const idle = stats
    .filter((item) => item.orders >= Number(minOrders) && item.idleDays >= Number(idleDays))
    .sort((a, b) => b.total - a.total);
  const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
  const link = (item: ClientStats) => {
    const number = whatsappNumber(item.client.phone);
    if (!number) return "";
    const text = message.replace(/\{nome\}/g, firstName(item.client.name));
    return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
  };
  async function copyList() {
    const text = idle
      .map((item) => `${item.client.name} — ${item.client.phone || "sem telefone"} — última compra ${shortDateBR(item.last)}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Lista copiada.");
    } catch {
      setCopied("Não foi possível copiar.");
    }
    window.setTimeout(() => setCopied(""), 2500);
  }
  return (
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="systemDialog clientInsightsDialog" role="dialog" aria-labelledby="client-insights-title">
        <header>
          <div>
            <small>CLIENTES</small>
            <h2 id="client-insights-title">Clientes VIP e clientes sumidos</h2>
            <p>Quem mais compra e quem comprava sempre e parou. Vendas diretas, sem canceladas.</p>
          </div>
          <button type="button" onClick={close} aria-label="Fechar">
            <X />
          </button>
        </header>
        <div className="segmented">
          <button className={tab === "vip" ? "active" : ""} onClick={() => setTab("vip")}>
            VIP ({Math.min(25, stats.length)})
          </button>
          <button className={tab === "idle" ? "active" : ""} onClick={() => setTab("idle")}>
            Sumidos ({idle.length})
          </button>
        </div>
        {tab === "vip" ? (
          <div className="clientInsightsList">
            {vip.map((item, index) => (
              <div key={item.client.id} className="clientInsightRow">
                <span className={"clientRank" + (index < 3 ? " top" : "")}>{index + 1}</span>
                <div className="clientInsightMain">
                  <b>{item.client.name}</b>
                  <small>
                    {item.orders} pedido(s) · ticket médio {brl(item.ticket)} · cliente desde {shortDateBR(item.first)} ·
                    última compra {shortDateBR(item.last)}
                    {item.idleDays >= 60 ? <em className="insightTag warn">sem comprar há {item.idleDays} dias</em> : null}
                  </small>
                </div>
                <div className="clientInsightValue">
                  <b>{brl(item.total)}</b>
                  <small>{vipTotal ? ((item.total / vipTotal) * 100).toFixed(1).replace(".", ",") : 0}% do faturamento</small>
                </div>
              </div>
            ))}
            {!vip.length ? <p className="empty">Nenhuma venda direta com cliente cadastrado.</p> : null}
          </div>
        ) : (
          <>
            <div className="clientIdleFilters">
              <label>
                <span>Sem comprar há</span>
                <SysSelect value={idleDays} onChange={(event) => setIdleDays(event.target.value)}>
                  <option value="60">60+ dias</option>
                  <option value="90">90+ dias</option>
                  <option value="120">120+ dias</option>
                  <option value="180">180+ dias</option>
                </SysSelect>
              </label>
              <label>
                <span>Comprou pelo menos</span>
                <SysSelect value={minOrders} onChange={(event) => setMinOrders(event.target.value)}>
                  <option value="2">2 pedidos</option>
                  <option value="3">3 pedidos</option>
                  <option value="5">5 pedidos</option>
                </SysSelect>
              </label>
              <button type="button" className="secondary" onClick={copyList} disabled={!idle.length}>
                <Copy /> Copiar lista
              </button>
            </div>
            <label className="clientMessageField">
              <span>Mensagem do WhatsApp ({"{nome}"} vira o primeiro nome do cliente)</span>
              <textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={3} />
            </label>
            {copied ? <p className="clientCopied">{copied}</p> : null}
            <div className="clientInsightsList">
              {idle.map((item) => {
                const href = link(item);
                return (
                  <div key={item.client.id} className="clientInsightRow">
                    <div className="clientInsightMain">
                      <b>{item.client.name}</b>
                      <small>
                        {item.orders} pedido(s) · {brl(item.total)} no total · última compra {shortDateBR(item.last)} (há{" "}
                        {item.idleDays} dias)
                        {item.intervalDays ? ` · comprava a cada ~${Math.max(1, Math.round(item.intervalDays))} dias` : ""}
                      </small>
                    </div>
                    {href ? (
                      <a className="clientWhatsappButton" href={href} target="_blank" rel="noreferrer">
                        <MessageCircle /> WhatsApp
                      </a>
                    ) : (
                      <span className="clientNoPhone">Sem telefone válido</span>
                    )}
                  </div>
                );
              })}
              {!idle.length ? (
                <p className="empty">Nenhum cliente frequente sumido com esses filtros. Bom sinal!</p>
              ) : null}
            </div>
          </>
        )}
        <footer>
          <button type="button" className="primary" onClick={close}>
            Fechar
          </button>
        </footer>
      </div>
    </div>
  );
}

// ─── Venda de perfume lacrado (revenda de fornecedor) ───────────────────────

/**
 * Lançamento de perfume lacrado comprado de um fornecedor parceiro e revendido.
 * O valor da venda no sistema é só o lucro da operação (cobrado − pago ao fornecedor):
 * não mexe no estoque de perfumes nem consome insumos.
 */
type SealedLine = { perfume: string; qty: number; salePrice?: number; cost?: number };

/** Perfumes de uma venda de lacrados (aceita o formato antigo, de um perfume só). */
function sealedLines(info?: V["sealedResale"]): SealedLine[] {
  if (!info) return [];
  if (info.lines?.length) return info.lines;
  return [{ perfume: info.perfume, qty: info.qty || 1, salePrice: info.salePrice, cost: info.cost }];
}

function SealedResaleDialog({
  d,
  set,
  saleId,
  close,
  notify,
}: {
  d: D;
  set: any;
  saleId?: number;
  close: () => void;
  notify: (message: string) => void;
}) {
  const existing = saleId ? d.sales.find((sale) => sale.id === saleId) : undefined;
  const info = existing?.sealedResale;
  const sellers = (d.teamMembers || []).filter((member) => member.active !== false);
  type LineDraft = { key: number; perfume: string; qty: string; salePrice: string; cost: string };
  const toDraft = (line: SealedLine, index: number): LineDraft => ({
    key: index,
    perfume: line.perfume,
    qty: String(line.qty || 1),
    salePrice: line.salePrice !== undefined ? String(line.salePrice) : "",
    cost: line.cost !== undefined ? String(line.cost) : "",
  });
  const [date, setDate] = useState(existing?.date || today());
  const [clientId, setClientId] = useState(existing?.clientId || 0);
  const [newClient, setNewClient] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [newClientPhone, setNewClientPhone] = useState("");
  const [lines, setLines] = useState<LineDraft[]>(
    info ? sealedLines(info).map(toDraft) : [{ key: 0, perfume: "", qty: "1", salePrice: "", cost: "" }],
  );
  const [supplier, setSupplier] = useState(info?.supplier || "");
  const [profit, setProfit] = useState(existing ? String(existing.total) : "");
  const [profitEdited, setProfitEdited] = useState(Boolean(existing));
  const [sellerId, setSellerId] = useState(
    existing?.sellerId ? String(existing.sellerId) : sellers.length === 1 ? String(sellers[0].id) : "",
  );
  const [payment, setPayment] = useState(existing?.payment || "Pix");
  const [received, setReceived] = useState(existing ? existing.paid >= existing.total : true);
  const [error, setError] = useState("");

  const updateLine = (key: number, patch: Partial<LineDraft>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const allPriced = lines.every((line) => line.salePrice.trim() && line.cost.trim());
  const computedProfit = allPriced
    ? lines.reduce((sum, line) => sum + parseDecimal(line.salePrice) - parseDecimal(line.cost), 0)
    : undefined;
  const shownProfit = profitEdited
    ? profit
    : computedProfit !== undefined
      ? String(Math.round(computedProfit * 100) / 100)
      : profit;

  function save() {
    setError("");
    const profitValue = parseDecimal(shownProfit);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError("Informe a data da venda.");
    if (!newClient && !clientId) return setError("Selecione o cliente ou cadastre um novo.");
    if (newClient && !newClientName.trim()) return setError("Informe o nome do novo cliente.");
    const finalLines: SealedLine[] = lines
      .filter((line) => line.perfume.trim())
      .map((line) => ({
        perfume: line.perfume.trim().slice(0, 160),
        qty: Math.max(1, Math.round(Number(line.qty) || 1)),
        salePrice: line.salePrice.trim() ? parseDecimal(line.salePrice) : undefined,
        cost: line.cost.trim() ? parseDecimal(line.cost) : undefined,
      }));
    if (!finalLines.length) return setError("Informe pelo menos um perfume vendido.");
    if (!Number.isFinite(profitValue) || profitValue < 0) return setError("Informe o lucro da operação (zero ou mais).");
    if (!sellerId) return setError("Selecione o vendedor.");
    const summary = finalLines.map((line) => `${line.perfume}${line.qty > 1 ? ` (x${line.qty})` : ""}`).join(", ");
    const priced = finalLines.every((line) => line.salePrice !== undefined && line.cost !== undefined);
    set((x: D) => {
      let clients = x.clients;
      let finalClientId = clientId;
      if (newClient) {
        finalClientId = Math.max(Date.now(), ...x.clients.map((client) => client.id + 1));
        clients = [
          ...clients,
          {
            id: finalClientId,
            name: newClientName.trim(),
            phone: formatClientPhone(newClientPhone),
            cpf: "",
            cep: "",
            number: "",
            complement: "",
            district: "",
            city: "",
            state: "",
            date,
            addresses: [],
          } as C,
        ];
      }
      const base: Partial<V> = existing || {};
      const sale: V = {
        ...(base as V),
        id: existing?.id ?? x.sales.reduce((max, current) => Math.max(max, current.id), 0) + 1,
        date,
        clientId: finalClientId,
        items: [],
        total: profitValue,
        paid: received ? profitValue : Math.min(existing?.paid || 0, profitValue),
        payment,
        installments: existing?.installments || [],
        prepared: true,
        sent: true,
        status: existing?.status || "active",
        sellerId: Number(sellerId),
        expenses: 0,
        channel: "direct",
        marketplaceFee: 0,
        shippingCost: 0,
        shippingPaidBy: "client",
        // Sem insumos: o perfume vai lacrado, direto do fornecedor.
        supplyOverrides: Object.fromEntries(
          packagingOptions({ items: [], status: "active" } as any, x.supplies).map((option) => [option.name, 0]),
        ),
        description: `Perfume lacrado: ${summary}`,
        sealedResale: {
          lines: finalLines,
          perfume: summary,
          qty: finalLines.reduce((sum, line) => sum + line.qty, 0),
          supplier: supplier || undefined,
          salePrice: priced ? finalLines.reduce((sum, line) => sum + (line.salePrice || 0), 0) : undefined,
          cost: priced ? finalLines.reduce((sum, line) => sum + (line.cost || 0), 0) : undefined,
        },
      };
      return {
        ...x,
        clients,
        sales: existing ? x.sales.map((item) => (item.id === sale.id ? sale : item)) : [sale, ...x.sales],
      };
    });
    notify(existing ? "Venda de perfume lacrado atualizada." : "Venda de perfume lacrado lançada.");
    close();
  }

  return (
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <form
        className="sealedResaleDialog"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <header>
          <div>
            <small>{existing ? "EDITAR LANÇAMENTO" : "NOVO LANÇAMENTO"}</small>
            <h2>Perfume lacrado</h2>
            <p>
              Revenda de perfume do fornecedor parceiro. O valor que entra no sistema é só o lucro
              da operação; o estoque de perfumes e os insumos não são alterados.
            </p>
          </div>
          <button type="button" className="sealedClose" onClick={close} aria-label="Fechar">
            <X />
          </button>
        </header>
        <div className="sealedGrid two">
          <label>
            <span>Data da venda</span>
            <DateInput value={date} max={today()} onChange={(event) => setDate(event.target.value)} />
          </label>
          <label>
            <span>Vendedor</span>
            <SysSelect value={sellerId} onChange={(event) => setSellerId(event.target.value)}>
              <option value="">Selecione...</option>
              {sellers.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </SysSelect>
          </label>
        </div>
        {newClient ? (
          <div className="sealedNewClient">
            <div className="sealedGrid two">
              <label>
                <span>Nome do novo cliente</span>
                <input value={newClientName} onChange={(event) => setNewClientName(event.target.value)} />
              </label>
              <label>
                <span>Telefone (opcional)</span>
                <input value={newClientPhone} onChange={(event) => setNewClientPhone(event.target.value)} />
              </label>
            </div>
            <button type="button" className="sealedLink" onClick={() => setNewClient(false)}>
              Escolher um cliente cadastrado
            </button>
          </div>
        ) : (
          <div className="sealedClientPicker">
            <SaleClientPicker
              clients={d.clients}
              selectedId={clientId}
              onSelect={(id) => setClientId(id)}
              onNewClient={() => setNewClient(true)}
            />
          </div>
        )}
        <div className="sealedLines">
          <div className="sealedLinesHead">
            <span>Perfumes vendidos</span>
            <small>Valores opcionais por perfume, para o lucro ser calculado sozinho</small>
          </div>
          {lines.map((line, index) => (
            <div key={line.key} className="sealedLine">
              <label className="sealedLinePerfume">
                <span>Perfume {lines.length > 1 ? index + 1 : ""}</span>
                <input
                  value={line.perfume}
                  maxLength={160}
                  placeholder="Ex.: Dior Sauvage Elixir 100 ml"
                  onChange={(event) => updateLine(line.key, { perfume: event.target.value })}
                />
              </label>
              <label className="sealedLineQty">
                <span>Qtd.</span>
                <input inputMode="numeric" value={line.qty} onChange={(event) => updateLine(line.key, { qty: event.target.value.replace(/\D/g, "") })} />
              </label>
              <label>
                <span>Cobrado (R$)</span>
                <input inputMode="decimal" value={line.salePrice} onChange={(event) => updateLine(line.key, { salePrice: event.target.value })} />
              </label>
              <label>
                <span>Pago ao fornecedor (R$)</span>
                <input inputMode="decimal" value={line.cost} onChange={(event) => updateLine(line.key, { cost: event.target.value })} />
              </label>
              <button
                type="button"
                className="sealedRemove"
                disabled={lines.length === 1}
                onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                aria-label={`Remover perfume ${index + 1}`}
              >
                <Trash2 />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="sealedAddLine"
            onClick={() =>
              setLines((current) => [
                ...current,
                { key: Math.max(0, ...current.map((item) => item.key)) + 1, perfume: "", qty: "1", salePrice: "", cost: "" },
              ])
            }
          >
            <Plus /> Adicionar outro perfume
          </button>
        </div>
        <div className="sealedGrid two">
          <label>
            <span>Fornecedor (opcional)</span>
            <SysSelect value={supplier} onChange={(event) => setSupplier(event.target.value)}>
              <option value="">Não informar</option>
              {d.suppliers.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </SysSelect>
          </label>
          <label className="sealedProfitField">
            <span>Lucro total da operação (R$)</span>
            <input
              inputMode="decimal"
              value={shownProfit}
              onChange={(event) => {
                setProfitEdited(true);
                setProfit(event.target.value);
              }}
            />
            <small>
              {computedProfit !== undefined && !profitEdited
                ? "Calculado: cobrado − pago ao fornecedor, somando os perfumes."
                : "Digite o lucro, ou preencha cobrado e pago de todos os perfumes."}
            </small>
          </label>
        </div>
        <div className="sealedGrid two">
          <label>
            <span>Forma de pagamento</span>
            <SysSelect value={payment} onChange={(event) => setPayment(event.target.value)}>
              {[...standardPayments, "Outro"].map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </SysSelect>
          </label>
          <label>
            <span>Lucro já recebido?</span>
            <SysSelect value={received ? "yes" : "no"} onChange={(event) => setReceived(event.target.value === "yes")}>
              <option value="yes">Sim</option>
              <option value="no">Não, fica a receber</option>
            </SysSelect>
          </label>
        </div>
        {error ? <p className="crmOrderError" role="alert">{error}</p> : null}
        <footer className="sealedFooter">
          <button type="button" className="sealedCancel" onClick={close}>
            Cancelar
          </button>
          <button type="submit" className="primary">
            {existing ? "Salvar alterações" : "Lançar venda"}
          </button>
        </footer>
      </form>
    </div>
  );
}

function InventoryProjection({ d }: { d: D }) {
  const inventoryCost = d.products.reduce(
    (sum, product) => sum + Math.max(0, product.stock) * product.cost,
    0,
  );
  const sales = d.sales.filter(
    (sale) =>
      sale.status !== "cancelled" &&
      !isNoCost(sale) &&
      !isHistoricalSale(sale),
  );
  const revenue = sales.reduce((sum, sale) => sum + sale.total, 0);
  const costs = sales.reduce((sum, sale) => {
    const breakdown = saleCostBreakdown(sale, d);
    return sum + breakdown.perfumeCost + breakdown.operatingExpenses;
  }, 0);
  const margin = revenue ? Math.max(0, Math.min(0.9, (revenue - costs) / revenue)) : 0;
  const projectedRevenue = margin ? inventoryCost / (1 - margin) : inventoryCost;
  return (
    <div className="panel inventoryProjection">
      <div>
        <span>Valor atual do estoque de perfumes</span>
        <b>{brl(inventoryCost)}</b>
        <small>Custo dos ml ainda disponíveis</small>
      </div>
      <div>
        <span>Projeção de vendas</span>
        <b>{brl(projectedRevenue)}</b>
        <small>Com base na margem média de {(margin * 100).toFixed(1).replace(".", ",")}%</small>
      </div>
      <div>
        <span>Lucro projetado do estoque</span>
        <b>{brl(Math.max(0, projectedRevenue - inventoryCost))}</b>
        <small>Estimativa, antes de novas despesas</small>
      </div>
    </div>
  );
}

function MarketplaceForecast({
  d,
  set,
  notify,
}: {
  d: D;
  set: any;
  notify: (message: string) => void;
}) {
  const terms = d.marketplacePayoutDays || { "TikTok Shop": 9, Shopee: 7 };
  const [editingTerms, setEditingTerms] = useState(false);
  const pending = d.sales
    .filter(
      (sale) =>
        isMarketplaceSale(sale) &&
        sale.status !== "cancelled" &&
        marketplacePending(sale),
    )
    .map((sale) => {
      const platform = sale.marketplace || "Shopee";
      const expected = (() => {
        const date = new Date(`${sale.date}T12:00:00`);
        date.setDate(date.getDate() + terms[platform]);
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
      })();
      return { sale, platform, expected };
    })
    .sort((a, b) => a.expected.localeCompare(b.expected));
  function saveTerms(event: any) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    const next = { Shopee: Number(form.shopee), "TikTok Shop": Number(form.tiktok) };
    if (!Number.isFinite(next.Shopee) || !Number.isFinite(next["TikTok Shop"]) || next.Shopee < 0 || next["TikTok Shop"] < 0) {
      void showAlert("Informe prazos válidos em dias.");
      return;
    }
    set((state: D) => ({ ...state, marketplacePayoutDays: next }));
    setEditingTerms(false);
    notify("Prazos de repasse atualizados.");
  }
  return (
    <div className="panel marketplaceForecast">
      <div className="forecastHead">
        <div>
          <h2>Previsão de recebimento de marketplaces</h2>
          <p>Shopee: {terms.Shopee} dias · TikTok Shop: {terms["TikTok Shop"]} dias</p>
        </div>
        <button type="button" className="iconButton" onClick={() => setEditingTerms(true)}>
          <Pencil /> Editar prazos
        </button>
      </div>
      <div className="forecastList">
        {pending.map(({ sale, platform, expected }) => (
          <div key={sale.id}>
            <span>#{orderNo(sale.id)} · {platform}</span>
            <b>{brl(amountDue(sale))}</b>
            <small>Previsão: {dateBR(expected)}</small>
          </div>
        ))}
        {!pending.length ? <p className="empty">Nenhum repasse pendente.</p> : null}
      </div>
      {editingTerms ? (
        <div className="overlay nestedOverlay">
          <form onSubmit={saveTerms}>
            <header>
              <div><small>CONFIGURAÇÃO</small><h2>Editar prazos de repasse</h2></div>
              <button type="button" onClick={() => setEditingTerms(false)}><X /></button>
            </header>
            <Field n="shopee" l="Prazo da Shopee (dias)" t="number" v={terms.Shopee} />
            <Field n="tiktok" l="Prazo do TikTok Shop (dias)" t="number" v={terms["TikTok Shop"]} />
            <footer>
              <button type="button" onClick={() => setEditingTerms(false)}>Cancelar</button>
              <button className="primary">Salvar prazos</button>
            </footer>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function ProfitControl({
  d,
  sales: providedSales,
  set,
  notify,
  initiallyOpen,
}: {
  d: D;
  sales?: V[];
  set: any;
  notify: (message: string) => void;
  initiallyOpen?: boolean;
}) {
  const [showOrders, setShowOrders] = useState(Boolean(initiallyOpen));
  const [salesFilter, setSalesFilter] = useState<"all" | "marketplace">("all");
  const [editingSale, setEditingSale] = useState<V | null>(null);
  const sales = (providedSales || d.sales).filter(
    (sale) =>
      sale.status !== "cancelled" &&
      !isHistoricalSale(sale) &&
      (salesFilter === "all" || isMarketplaceSale(sale)),
  );
  const rows = sales.map((sale) => {
    const perfumeDetails = sale.items.map((item, index) => {
      const product = d.products.find((p) => p.id === item.productId);
      const ml = Number(item.ml) || 0;
      const unitCost = Number(item.unitCost ?? product?.cost ?? 0);
      return {
        key: `${item.productId}-${index}`,
        name: isFabioItem(item) ? saleItemName(item, d) : product?.name || `Perfume ${index + 1}`,
        ml,
        unitCost,
        total: ml * unitCost,
      };
    });
    const perfumeCost = perfumeDetails.reduce((sum, item) => sum + item.total, 0);
    const expenseBreakdown = saleExpenseBreakdown(sale, d);
    const expenses = expenseBreakdown.total;
    const profit = (isNoCost(sale) ? 0 : sale.total) - perfumeCost - expenses;
    const orderMargin =
      !isNoCost(sale) && sale.total > 0 ? (profit / sale.total) * 100 : null;
    return {
      sale,
      perfumeCost,
      perfumeDetails,
      expenses,
      expenseBreakdown,
      profit,
      orderMargin,
    };
  });
  const revenue = rows.reduce(
    (sum, row) => sum + (isNoCost(row.sale) ? 0 : row.sale.total),
    0,
  );
  const perfumeCost = rows.reduce((sum, row) => sum + row.perfumeCost, 0);
  const expenses = rows.reduce((sum, row) => sum + row.expenses, 0);
  const profit = revenue - perfumeCost - expenses;
  const margin = revenue ? (profit / revenue) * 100 : 0;
  return (
    <>
    <div className="panel profitControl">
      <div className="panelHeading">
        <div>
          <span className="eyebrow">Rentabilidade</span>
          <h2>Margem e despesas por pedido</h2>
          <p>
            Preço vendido, custo por ml e despesas do período selecionado.
          </p>
        </div>
        <label className="profitChannelFilter">
          <span>Origem das vendas</span>
          <SysSelect
            value={salesFilter}
            onChange={(event) => setSalesFilter(event.target.value as "all" | "marketplace")}
            aria-label="Filtrar vendas por origem"
          >
            <option value="all">Todas as vendas</option>
            <option value="marketplace">Apenas marketplaces (TikTok e Shopee)</option>
          </SysSelect>
        </label>
      </div>
      <Cards
        v={[
          [brl(perfumeCost), "Custo dos perfumes"],
          [brl(expenses), "Taxas e despesas"],
          [brl(profit), "Lucro estimado"],
          [`${margin.toFixed(1).replace(".", ",")}%`, "Margem estimada"],
        ]}
      />
      <div className="marginTrack">
        <i style={{ width: `${Math.max(0, Math.min(100, margin))}%` }} />
      </div>
      <button
        type="button"
        className="iconButton profitOrdersToggle"
        onClick={() => setShowOrders((visible) => !visible)}
      >
        {showOrders ? "Ocultar pedidos" : "Ver pedidos"}
      </button>
      {showOrders ? <div className="table profitOrdersTableWrap">
        <table className="profitOrdersTable">
          <thead>
            <tr>
              <th>Pedido</th>
              <th>Venda</th>
              <th>Custo perfume</th>
              <th>Despesas</th>
              <th>Lucro</th>
              <th>Margem de lucro</th>
              <th>Ação</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(
              ({
                sale,
                perfumeCost: cost,
                perfumeDetails,
                expenses: expense,
                expenseBreakdown,
                profit: rowProfit,
                orderMargin,
              }) => (
                <tr key={sale.id}>
                  <td>#{orderNo(sale.id)}</td>
                  <td>{brl(sale.total)}</td>
                  <td>
                    <b>{brl(cost)}</b>
                    <details className="expenseBreakdownDetails profitCostDetails">
                      <summary>Ver custos</summary>
                      <span className="expenseBreakdownSupplies">
                        {perfumeDetails.length ? perfumeDetails.map((item) => (
                          <small key={item.key} className="profitPerfumeLine">
                            <strong>{item.name} — {item.ml.toLocaleString("pt-BR")} ml</strong>
                            <span>{brl(item.unitCost)}/ml × {item.ml.toLocaleString("pt-BR")} ml = <b>{brl(item.total)}</b></span>
                          </small>
                        )) : <small>Nenhum perfume registrado neste pedido.</small>}
                      </span>
                      <small className="expenseBreakdownTotal">
                        <span>Total dos perfumes</span>
                        <b>{brl(cost)}</b>
                      </small>
                    </details>
                  </td>
                  <td>
                    <b>{brl(expense)}</b>
                    <details className="expenseBreakdownDetails">
                      <summary>Ver despesas</summary>
                      <small className="expenseBreakdownLine">
                        <span>Insumos</span>
                        <b>{brl(expenseBreakdown.supplies)}</b>
                      </small>
                      {expenseBreakdown.freight > 0 ? (
                        <small className="expenseBreakdownLine expenseFreight">
                          <span>Frete pago pela DAF</span>
                          <b>{brl(expenseBreakdown.freight)}</b>
                        </small>
                      ) : null}
                      {expenseBreakdown.marketplace > 0 ? (
                        <small className="expenseBreakdownLine">
                          <span>Taxa marketplace</span>
                          <b>{brl(expenseBreakdown.marketplace)}</b>
                        </small>
                      ) : null}
                      {expenseBreakdown.extra > 0 ? (
                        <small className="expenseBreakdownLine">
                          <span>Despesas extras</span>
                          <b>{brl(expenseBreakdown.extra)}</b>
                        </small>
                      ) : null}
                      <span className="expenseBreakdownSupplies">
                        {packaging(sale, d.supplies).lines.map((line) => (
                          <small key={line.name}>
                            {line.qty} × {line.name}:{" "}
                            {line.missing
                              ? "Custo não cadastrado"
                              : brl(line.total)}
                          </small>
                        ))}
                      </span>
                      <small className="expenseBreakdownTotal">
                        <span>Total das despesas</span>
                        <b>{brl(expenseBreakdown.total)}</b>
                      </small>
                    </details>
                  </td>
                  <td>{brl(rowProfit)}</td>
                  <td className={orderMargin !== null && orderMargin < 0 ? "profitMargin negative" : "profitMargin"}>
                    {orderMargin === null
                      ? "—"
                      : `${orderMargin.toFixed(1).replace(".", ",")}%`}
                  </td>
                  <td>
                    <button
                      className="iconButton"
                      onClick={() => setEditingSale(sale)}
                    >
                      <Pencil /> Editar despesa
                    </button>
                  </td>
                </tr>
              ),
            )}
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="profitOrdersEmpty">Nenhuma venda encontrada para este filtro no período selecionado.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div> : null}
    </div>
    {editingSale ? (
      <SaleCostEditor
        key={editingSale.id}
        sale={editingSale}
        d={d}
        close={() => setEditingSale(null)}
        save={(updatedSale) => {
          set((state: D) => {
            let supplies = moveSupplyStock(state.supplies, editingSale, 1);
            supplies = moveSupplyStock(supplies, updatedSale, -1);
            return syncFabioPayable(
              {
                ...state,
                supplies,
                sales: state.sales.map((sale) => sale.id === updatedSale.id ? updatedSale : sale),
              },
              updatedSale.id,
            );
          });
          setEditingSale(null);
          notify(`Custos do pedido #${orderNo(updatedSale.id)} atualizados.`);
        }}
      />
    ) : null}
    </>
  );
}

function SaleCostEditor({ sale, d, close, save }: { sale: V; d: D; close: () => void; save: (sale: V) => void }) {
  const supplyOptions = packagingOptions(sale, d.supplies);
  const [extraExpenses, setExtraExpenses] = useState(Number(sale.expenses || 0));
  const [marketplaceFee, setMarketplaceFee] = useState(Number(sale.marketplaceFee || 0));
  const [freightPayer, setFreightPayer] = useState<"client" | "daf">(sale.shippingPaidBy || (sale.shippingCost ? "daf" : "client"));
  const [freightCost, setFreightCost] = useState(Number(sale.shippingCost || 0));
  const [unitCosts, setUnitCosts] = useState(sale.items.map((item) => item.unitCost ?? d.products.find((product) => product.id === item.productId)?.cost ?? 0));
  const [supplyQuantities, setSupplyQuantities] = useState<Record<string, number>>(Object.fromEntries(supplyOptions.map(({ name, automaticQty }) => [name, sale.supplyOverrides?.[name] ?? automaticQty])));
  const previewSale: V = {
    ...sale,
    expenses: extraExpenses,
    marketplaceFee,
    shippingPaidBy: freightPayer,
    shippingCost: freightPayer === "daf" ? freightCost : 0,
    supplyOverrides: supplyQuantities,
    items: sale.items.map((item, index) => ({ ...item, unitCost: Math.max(0, unitCosts[index] || 0) })),
  };
  const perfumeCost = previewSale.items.reduce((sum, item) => sum + item.ml * Number(item.unitCost || 0), 0);
  const supplyCost = packaging(previewSale, d.supplies).total;
  const totalExpenses = extraExpenses + marketplaceFee + Number(previewSale.shippingCost || 0) + supplyCost;
  const profit = previewSale.total - perfumeCost - totalExpenses;
  return (
    <div className="overlay">
      <form className="costEditor" onSubmit={(event) => { event.preventDefault(); save(previewSale); }}>
        <header><div><small>CUSTOS DO PEDIDO #{orderNo(sale.id)}</small><h2>Editar despesas e margem</h2></div><button type="button" onClick={close}><X /></button></header>
        <div className="row">
          <label><span>Despesas extras</span><input type="number" min="0" step="0.01" value={extraExpenses} onChange={(e) => setExtraExpenses(parseDecimal(e.target.value))} /></label>
          <label><span>Taxa do marketplace</span><input type="number" min="0" step="0.01" value={marketplaceFee} onChange={(e) => setMarketplaceFee(parseDecimal(e.target.value))} disabled={!isMarketplaceSale(sale)} /></label>
        </div>
        <Choices label="Frete pago pelo" a={["Cliente", "DAF"]} v={freightPayer === "daf" ? "DAF" : "Cliente"} set={(value) => setFreightPayer(value === "DAF" ? "daf" : "client")} />
        {freightPayer === "daf" ? <label><span>Valor do frete</span><input type="number" min="0" step="0.01" value={freightCost} onChange={(e) => setFreightCost(parseDecimal(e.target.value))} /></label> : null}
        <div className="costEditorSection"><h3>Custo dos perfumes</h3>{sale.items.map((item, index) => <label key={`${item.productId}-${index}`}><span>{isFabioItem(item) ? saleItemName(item, d) : d.products.find((product) => product.id === item.productId)?.name || `Perfume ${index + 1}`} — {item.ml} ml · custo por ml</span><input type="number" min="0" step="0.01" value={unitCosts[index] || 0} onChange={(e) => setUnitCosts((current) => { const next = [...current]; next[index] = parseDecimal(e.target.value); return next; })} /></label>)}</div>
        <div className="costEditorSection"><h3>Insumos e suprimentos</h3>{supplyOptions.map(({ name }) => <label key={name}><span>{name}</span><input type="number" min="0" step="1" value={supplyQuantities[name] || 0} onChange={(e) => setSupplyQuantities((current) => ({ ...current, [name]: Math.max(0, parseDecimal(e.target.value)) }))} /></label>)}</div>
        <div className="costEditorSummary"><span>Perfumes <b>{brl(perfumeCost)}</b></span><span>Insumos <b>{brl(supplyCost)}</b></span><span>Despesas totais <b>{brl(totalExpenses)}</b></span><span>Lucro estimado <b>{brl(profit)}</b></span></div>
        <footer><button type="button" onClick={close}>Cancelar</button><button className="primary">Salvar custos</button></footer>
      </form>
    </div>
  );
}

function PackagingSummary({ d }: { d: D }) {
  const active = d.sales.filter((s) => s.status !== "cancelled");
  const cost = active.reduce((n, s) => n + packaging(s, d.supplies).total, 0);
  const missing = [
    ...new Set(active.flatMap((s) => packaging(s, d.supplies).missing)),
  ];
  const revenue = active.reduce((n, s) => n + (isNoCost(s) ? 0 : s.total), 0);
  const otherCosts = active.reduce((n, s) => {
    const expenseBreakdown = saleExpenseBreakdown(s, d);
    const perfumeCost = s.items.reduce(
      (sum, i) =>
        sum +
        i.ml *
          (i.unitCost ??
            d.products.find((p) => p.id === i.productId)?.cost ??
            0),
      0,
    );
    return (
      n +
      expenseBreakdown.freight +
      expenseBreakdown.marketplace +
      expenseBreakdown.extra +
      perfumeCost
    );
  }, 0);
  return (
    <div className="panel">
      <h2>Custos e resultado</h2>
      <Cards
        v={[
          [brl(cost), "Insumos dos pedidos"],
          [brl(revenue - cost - otherCosts), "Lucro estimado"],
          [
            (revenue
              ? ((revenue - cost - otherCosts) / revenue) * 100
              : 0
            ).toFixed(1) + "%",
            "Margem estimada",
          ],
        ]}
      />
      <p>
        Insumos calculados pelos preços unitários atuais e baixados
        automaticamente do estoque em cada pedido.
      </p>
      {missing.length ? (
        <p>Custos incompletos: confira {missing.join(", ")}.</p>
      ) : null}
    </div>
  );
}

function InventoryEdit({
  modal,
  d,
  set,
  close,
}: {
  modal: NonNullable<Modal>;
  d: D;
  set: any;
  close: () => void;
}) {
  const supply =
    modal.type === "supplyEdit"
      ? d.supplies.find((s) => s.id === modal.id)
      : undefined;
  const purchase =
    modal.type === "purchaseEdit"
      ? d.purchases.find((p) => p.id === modal.id)
      : undefined;
  const [error, setError] = useState("");
  function save(e: any) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (supply) {
      const stock = Number(f.stock),
        cost = Number(f.cost);
      if (stock < 0 || cost < 0 || !Number.isFinite(stock + cost)) {
        setError("Informe valores válidos.");
        return;
      }
      set((x: D) => ({
        ...x,
        supplies: x.supplies.map((s) =>
          s.id === supply.id
            ? activateNextSupplyLot({
                ...s,
                name: String(f.name),
                unit: String(f.unit),
                // O campo é a contagem física total; os lotes na fila continuam
                // separados (para o custo), e o lote atual fica com o restante.
                ...supplyCountAdjustment(s, stock),
                cost,
                attachCost: f.attachCost === "Sim",
              })
            : s,
        ),
      }));
    } else if (purchase) {
      const qty = Number(f.qty),
        total = Number(f.total),
        ml = purchase.type === "Perfume" ? Number(f.ml) : undefined;
      if (
        qty <= 0 ||
        total < 0 ||
        (ml !== undefined && ml <= 0) ||
        !Number.isFinite(qty + total + (ml || 0))
      ) {
        setError("Quantidade e volume devem ser positivos.");
        return;
      }
      if (
        purchase.type === "Perfume" &&
        purchase.arrivalStatus === "pending"
      ) {
        set((x: D) => ({
          ...x,
          purchases: x.purchases.map((item) =>
            item.id === purchase.id
              ? {
                  ...item,
                  date: String(f.date),
                  supplier: String(f.supplier),
                  qty,
                  total,
                  mlPerBottle: ml,
                }
              : item,
          ),
        }));
        close();
        return;
      }

      const product = d.products.find(
        (p) =>
          `${p.brand} ${p.name}`.trim().toLowerCase() ===
          purchase.description.trim().toLowerCase(),
      );
      const item = d.supplies.find(
        (s) =>
          s.name.trim().toLowerCase() ===
          purchase.description.trim().toLowerCase(),
      );
      const queuedLot = item?.pendingLots?.find(
        (lot) => lot.purchaseId === purchase.id,
      );
      if (item && purchase.type !== "Perfume" && queuedLot) {
        const newCost = total / (qty || 1);
        set((x: D) => ({
          ...x,
          purchases: x.purchases.map((p) =>
            p.id === purchase.id
              ? {
                  ...p,
                  date: String(f.date),
                  supplier: String(f.supplier),
                  qty,
                  total,
                }
              : p,
          ),
          supplies: x.supplies.map((supplyItem) =>
            supplyItem.id === item.id
              ? {
                  ...supplyItem,
                  pendingLots: (supplyItem.pendingLots || []).map((lot) =>
                    lot.purchaseId === purchase.id
                      ? { ...lot, qty, cost: newCost }
                      : lot,
                  ),
                }
              : supplyItem,
          ),
        }));
        close();
        return;
      }
      const target = purchase.type === "Perfume" ? product : item;
      if (!target) {
        setError(
          "O item original não foi encontrado no estoque. Restaure o nome original antes de editar esta compra.",
        );
        return;
      }
      const before = purchase.qty * (purchase.mlPerBottle || 1),
        after = qty * (ml || 1),
        delta = after - before;
      if (target.stock + delta < 0) {
        setError(
          "A correção deixaria o estoque negativo. Confira as vendas e a quantidade da compra.",
        );
        return;
      }
      const newCost = total / after;
      set((x: D) => ({
        ...x,
        purchases: x.purchases.map((p) =>
          p.id === purchase.id
            ? {
                ...p,
                date: String(f.date),
                supplier: String(f.supplier),
                qty,
                total,
                mlPerBottle: ml,
              }
            : p,
        ),
        products: x.products.map((p) =>
          product && p.id === product.id
            ? { ...p, stock: p.stock + delta, cost: newCost }
            : p,
        ),
        supplies: x.supplies.map((s) => {
          if (!item || purchase.type === "Perfume" || s.id !== item.id) return s;
          const stock = s.stock + delta;
          return {
            ...s,
            stock,
            cost: newCost,
            activeLotQty:
              s.activeLotPurchaseId === purchase.id
                ? Math.max(stock, qty)
                : Math.max(stock, Number(s.activeLotQty) || 0),
          };
        }),
      }));
    }
    close();
  }
  return (
    <div className="overlay inventoryEditOverlay">
      <form className="inventoryEditForm" onSubmit={save}>
        <header>
          <h2>{supply ? "Editar suprimento" : "Editar compra"}</h2>
          <button type="button" onClick={close}>
            <X />
          </button>
        </header>
        {supply ? (
          <>
            <Field n="name" l="Nome" v={supply.name} />
            <Field n="unit" l="Unidade" v={supply.unit} />
            <Field
              n="stock"
              l={supplyPendingQty(supply) > 0 ? "Estoque atual (contagem total, incluindo o próximo lote)" : "Estoque atual"}
              t="number"
              v={supplyOnHand(supply)}
            />
            <Field
              n="cost"
              l="Preço por unidade (R$)"
              t="number"
              v={Number((Number(supply.cost) || 0).toFixed(6))}
            />
            <Choices
              name="attachCost"
              label="Atrelar custo na venda?"
              a={["Sim", "Não"]}
              v={supply.attachCost ? "Sim" : "Não"}
            />
          </>
        ) : purchase ? (
          <>
            <p>{purchase.description}</p>
            <Field n="date" l="Data" t="date" v={purchase.date} />
            <Field n="supplier" l="Fornecedor" v={purchase.supplier} />
            <Field n="qty" l="Quantidade" t="number" v={purchase.qty} />
            {purchase.type === "Perfume" ? (
              <Field
                n="ml"
                l="ml por frasco"
                t="number"
                v={purchase.mlPerBottle}
              />
            ) : null}
            <Field n="total" l="Total pago" t="number" v={purchase.total} />
            {purchase.type === "Perfume" &&
            purchase.arrivalStatus === "pending" ? (
              <p>
                Esta compra ainda está pendente. As alterações serão salvas
                somente na fila e não modificarão o estoque até a chegada.
              </p>
            ) : (
              <p>
                A quantidade altera o estoque pela diferença. O preço unitário
                será atualizado para o valor desta compra corrigida.
              </p>
            )}
          </>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        <footer>
          <button type="button" onClick={close}>
            Cancelar
          </button>
          <button className="primary">Salvar alterações</button>
        </footer>
      </form>
    </div>
  );
}

function SaleClientPicker({
  clients,
  selectedId,
  onSelect,
  onNewClient,
}: {
  clients: C[];
  selectedId: number;
  onSelect: (id: number) => void;
  onNewClient: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = clients.find((client) => client.id === selectedId);
  const filtered = clients
    .filter((client) =>
      smartSearchMatch(
        query,
        client.name,
        client.cpf,
        client.phone,
        client.city,
        client.state,
      ),
    )
    .sort((a, b) =>
      a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }),
    );

  return (
    <div className="saleClientSelector">
      <span className="saleClientSelectorLabel">Cliente</span>
      <button
        type="button"
        className={"saleClientSelectorButton" + (open ? " open" : "")}
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
      >
        <span>
          <b>{selected?.name || "Selecionar cliente"}</b>
          <small>
            {selected
              ? [selected.cpf, selected.phone].filter(Boolean).join(" · ") ||
                "Cliente cadastrado"
              : "Pesquise por nome ou CPF"}
          </small>
        </span>
        <ChevronDown />
      </button>
      {open ? (
        <div className="saleClientSelectorPopover">
          <label className="saleClientSelectorSearch">
            <Search />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nome, CPF ou telefone"
            />
          </label>
          <div className="saleClientSelectorResults">
            {filtered.map((client) => (
              <button
                type="button"
                key={client.id}
                className={client.id === selectedId ? "selected" : ""}
                onClick={() => {
                  onSelect(client.id);
                  setOpen(false);
                  setQuery("");
                }}
              >
                <span>
                  <b>{client.name}</b>
                  <small>
                    {[client.cpf, client.phone, client.city, client.state]
                      .filter(Boolean)
                      .join(" · ") || "Sem dados adicionais"}
                  </small>
                </span>
                {client.id === selectedId ? <Check /> : null}
              </button>
            ))}
            {!filtered.length ? (
              <p className="empty">Nenhum cliente encontrado.</p>
            ) : null}
          </div>
          <button
            type="button"
            className="primary saleClientCreateInside"
            onClick={() => {
              setOpen(false);
              setQuery("");
              onNewClient();
            }}
          >
            <Plus /> Cadastrar novo cliente
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Form({
  modal,
  d,
  set,
  close,
}: {
  modal: Modal;
  d: D;
  set: any;
  close: () => void;
}) {
  const crmReserved = useContext(CrmReservedContext);
  const type = modal!.type,
    existingSale = d.sales.find((s) => s.id === modal!.id),
    existingClient = d.clients.find((c) => c.id === modal!.id),
    existingProduct = d.products.find((p) => p.id === modal!.id),
    existingSupplier =
      type === "supplier" && modal!.id !== undefined
        ? d.suppliers[modal!.id]
        : undefined;
  const existingSupplierType: SupplierType =
    existingSupplier !== undefined
      ? d.supplierTypes?.[existingSupplier] || "Outros"
      : "Outros";
  const isOldSale = type === "oldSale";
  const isSale = type === "sale" || type === "marketplace" || isOldSale;
  const isMarketplace =
    type === "marketplace" || existingSale?.channel === "marketplace";
  const existingInstallments = existingSale?.installments?.length
    ? existingSale.installments
    : existingSale?.dueDate
      ? [
          {
            date: existingSale.dueDate,
            amount:
              existingSale.installment ||
              Math.max(0, existingSale.total - existingSale.paid),
          },
        ]
      : [];
  const [pay, setPay] = useState(
      isMarketplace ? "À prazo" : existingSale?.payment || "Pix",
    ),
    [lines, setLines] = useState(existingSale?.items.length || 1),
    [apcLines, setApcLines] = useState<boolean[]>(
      existingSale?.items.map((item) => Boolean(item.isApc)) || [],
    ),
    [fabioLines, setFabioLines] = useState<boolean[]>(
      existingSale?.items.map((item) => isFabioItem(item)) || [],
    ),
    [kind, setKind] = useState("Perfume"),
    [newSupplier, setNewSupplier] = useState(false),
    [newClient, setNewClient] = useState(false),
    [saleClientId, setSaleClientId] = useState(existingSale?.clientId || 0),
    [newClientDialogOpen, setNewClientDialogOpen] = useState(false),
    [saleClientError, setSaleClientError] = useState(""),
    [sellerPromptOpen, setSellerPromptOpen] = useState(false),
    [selectedSellerId, setSelectedSellerId] = useState(existingSale?.sellerId || 0),
    [addressCount, setAddressCount] = useState(
      existingClient?.addresses.length || 1,
    ),
    [purchaseCalc, setPurchaseCalc] = useState({ qty: 0, ml: 0, total: 0 }),
    [pendingPerfumeForm, setPendingPerfumeForm] = useState<Record<string, any> | null>(null),
    [purchasePayment, setPurchasePayment] = useState<"À vista" | "À prazo">("À vista"),
    [purchaseInstallmentLines, setPurchaseInstallmentLines] = useState(1),
    [purchaseTotal, setPurchaseTotal] = useState(0),
    [supplyCalc, setSupplyCalc] = useState({ qty: 0, total: 0 }),
    [installmentLines, setInstallmentLines] = useState(
      existingInstallments.length || 1,
    ),
    [saleAmounts, setSaleAmounts] = useState({
      total: existingSale?.total || 0,
      paid: existingSale?.paid || 0,
    });
  const [saleVolumes, setSaleVolumes] = useState<number[]>(
    existingSale?.items.map((item) => item.ml) || [],
  );
  const formRef = useRef<HTMLFormElement | null>(null);
  const saleVolumeTimerRef = useRef<number | null>(null);
  const stockWarningTimerRef = useRef<number | null>(null);
  const saleAmountTimerRef = useRef<number | null>(null);
  const sellerIdRef = useRef(existingSale?.sellerId || 0);
  const [stockWarnings, setStockWarnings] = useState<Record<number, string>>({});
  const [clientDraft, setClientDraft] = useState({
    name: existingClient?.name || "",
    phone: formatClientPhone(existingClient?.phone || ""),
    cpf: formatCpf(existingClient?.cpf || ""),
    cep: existingClient?.cep || "",
    address: existingClient?.addresses[0]?.value || "",
    number: existingClient?.number || "",
    complement:
      existingClient?.complement ||
      existingClient?.addresses[0]?.complement ||
      "",
    district: existingClient?.district || "",
    city: existingClient?.city || "",
    state: existingClient?.state || "",
    leadSource: existingClient?.leadSource || "",
    label: existingClient?.addresses[0]?.label || "Principal",
  });
  const [clientLookupMessage, setClientLookupMessage] = useState("");

  const saleSelectableProducts = useMemo(
    () =>
      d.products.filter(
        (product) =>
          product.stock > 0 ||
          Boolean(
            existingSale?.items.some((item) => item.productId === product.id),
          ),
      ),
    [d.products, existingSale],
  );

  const saleSupplyItems = useMemo(
    () =>
      Array.from({ length: lines }, (_, index) => ({
        ml: saleVolumes[index] || 0,
        isApc: Boolean(apcLines[index]),
      })),
    [lines, saleVolumes, apcLines],
  );

  useEffect(
    () => () => {
      if (saleVolumeTimerRef.current)
        window.clearTimeout(saleVolumeTimerRef.current);
      if (stockWarningTimerRef.current)
        window.clearTimeout(stockWarningTimerRef.current);
      if (saleAmountTimerRef.current)
        window.clearTimeout(saleAmountTimerRef.current);
    },
    [],
  );

  function scheduleSaleAmount(key: "total" | "paid", value: number) {
    if (saleAmountTimerRef.current)
      window.clearTimeout(saleAmountTimerRef.current);
    saleAmountTimerRef.current = window.setTimeout(() => {
      setSaleAmounts((current) => ({ ...current, [key]: value }));
    }, 90);
  }
  function addBrandFromForm(brand: string) {
    const clean = brand.trim();
    if (!clean) return;
    set((state: D) => ({
      ...state,
      brands: state.brands.some(
        (item) =>
          item.localeCompare(clean, "pt-BR", { sensitivity: "base" }) === 0,
      )
        ? state.brands
        : [...state.brands, clean],
    }));
  }
  const [supplyOverrides, setSupplyOverrides] = useState<
    Record<string, number>
  >(existingSale?.supplyOverrides || {});
  const [shippingPaidBy, setShippingPaidBy] = useState<"Cliente" | "DAF">(
    existingSale?.shippingPaidBy === "daf" || Number(existingSale?.shippingCost || 0) > 0
      ? "DAF"
      : "Cliente",
  );
  const existingShippingMethod = existingSale?.shippingMethod || "";
  const [deliveryMethod, setDeliveryMethod] = useState(
    existingShippingMethod.startsWith("Correios")
      ? "Correios"
      : existingShippingMethod,
  );
  const [correiosDeliveryMethod, setCorreiosDeliveryMethod] = useState(
    existingShippingMethod === "Correios Sedex"
      ? "Correios Sedex"
      : existingShippingMethod === "Correios Mini"
        ? "Correios Mini"
        : existingShippingMethod === "Correios PAC"
          ? "Correios PAC"
          : "",
  );
  function findClientByCpf(value: string) {
    const cpf = value.replace(/\D/g, "");
    if (cpf.length !== 11) return;
    const found = d.clients.find(
      (client) =>
        client.id !== existingClient?.id &&
        client.cpf.replace(/\D/g, "") === cpf,
    );
    if (!found) return;
    setClientDraft({
      name: found.name,
      phone: found.phone,
      cpf: found.cpf,
      cep: found.cep,
      address: found.addresses[0]?.value || "",
      number: found.number || "",
      complement: found.complement || found.addresses[0]?.complement || "",
      district: found.district || "",
      city: found.city || "",
      state: found.state || "",
      leadSource: found.leadSource || "",
      label: found.addresses[0]?.label || "Principal",
    });
    setClientLookupMessage(`Cliente encontrado: ${found.name}`);
  }
  async function fillAddressFromCep(value: string) {
    const cep = value.replace(/\D/g, "");
    if (cep.length !== 8) return;
    setClientLookupMessage("Consultando CEP...");
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const address = await response.json();
      if (!response.ok || address.erro) throw new Error("CEP não encontrado");
      setClientDraft((current) => ({
        ...current,
        cep: address.cep || current.cep,
        address: address.logradouro || current.address,
        district: address.bairro || "",
        city: address.localidade || "",
        state: address.uf || "",
      }));
      setClientLookupMessage("Endereço preenchido pelo CEP.");
    } catch {
      setClientLookupMessage("Não foi possível localizar este CEP.");
    }
  }
  function openNewSaleClient() {
    setClientDraft({
      name: "",
      phone: "",
      cpf: "",
      cep: "",
      address: "",
      number: "",
      complement: "",
      district: "",
      city: "",
      state: "",
      leadSource: "",
      label: "Principal",
    });
    setClientLookupMessage("");
    setNewClientDialogOpen(true);
  }

  function saveNewSaleClient() {
    const cleanName = clientDraft.name.trim();
    if (!cleanName) {
      setClientLookupMessage("Informe o nome do cliente.");
      return;
    }
    const cpfDigits = clientDraft.cpf.replace(/\D/g, "");
    const duplicated = cpfDigits
      ? d.clients.find(
          (client) => client.cpf.replace(/\D/g, "") === cpfDigits,
        )
      : undefined;
    if (duplicated) {
      setSaleClientId(duplicated.id);
      setSaleClientError("");
      setNewClientDialogOpen(false);
      setClientLookupMessage("");
      return;
    }
    const id = Math.max(
      Date.now(),
      d.clients.reduce((max, client) => Math.max(max, client.id), 0) + 1,
    );
    const address = clientDraft.address.trim();
    const client: C = {
      id,
      name: cleanName,
      phone: formatClientPhone(clientDraft.phone),
      cpf: formatCpf(clientDraft.cpf),
      cep: clientDraft.cep.trim(),
      number: clientDraft.number.trim(),
      complement: clientDraft.complement.trim(),
      district: clientDraft.district.trim(),
      city: clientDraft.city.trim(),
      state: clientDraft.state.trim(),
      leadSource: MANUAL_LEAD_SOURCES.includes(
        clientDraft.leadSource as LeadSource,
      )
        ? (clientDraft.leadSource as LeadSource)
        : undefined,
      date: today(),
      addresses: address
        ? [
            {
              label: clientDraft.label || "Principal",
              value: address,
              complement: clientDraft.complement.trim(),
              district: clientDraft.district.trim(),
              city: clientDraft.city.trim(),
              state: clientDraft.state.trim(),
            },
          ]
        : [],
    };
    set((state: D) => ({ ...state, clients: [...state.clients, client] }));
    setSaleClientId(id);
    setSaleClientError("");
    setNewClientDialogOpen(false);
  }

  function chooseSeller(memberId: number) {
    sellerIdRef.current = memberId;
    setSelectedSellerId(memberId);
    setSellerPromptOpen(false);
    window.setTimeout(() => formRef.current?.requestSubmit(), 0);
  }

  function collectSaleStockWarnings(
    form: HTMLFormElement,
    overrideIndex?: number,
    overrideValue?: number,
  ) {
    const requestedByProduct = new Map<
      number,
      { product: P; total: number; lineIndexes: number[] }
    >();

    for (let lineIndex = 0; lineIndex < lines; lineIndex += 1) {
      if (fabioLines[lineIndex]) continue;
      const typedProduct = String(
        (
          form.elements.namedItem(
            "productName" + lineIndex,
          ) as HTMLInputElement | null
        )?.value || "",
      );
      const product = resolveSaleProduct(d.products, typedProduct, {
        preferredId: existingSale?.items[lineIndex]?.productId,
        preferApc: Boolean(apcLines[lineIndex]),
      });
      if (!product) continue;

      const value =
        lineIndex === overrideIndex
          ? Math.max(0, Number(overrideValue) || 0)
          : Math.max(
              0,
              parseDecimal(
                (
                  form.elements.namedItem(
                    "ml" + lineIndex,
                  ) as HTMLInputElement | null
                )?.value,
              ),
            );

      const current = requestedByProduct.get(product.id) || {
        product,
        total: 0,
        lineIndexes: [],
      };
      current.total += value;
      current.lineIndexes.push(lineIndex);
      requestedByProduct.set(product.id, current);
    }

    const warnings: Record<number, string> = {};
    requestedByProduct.forEach(({ product, total, lineIndexes }) => {
      const restoredMl =
        existingSale && existingSale.status !== "cancelled"
          ? existingSale.items
              .filter((item) => item.productId === product.id)
              .reduce((sum, item) => sum + item.ml, 0)
          : 0;
      const availableMl = Math.max(0, product.stock + restoredMl);
      if (total <= availableMl + 0.0001) return;

      const formatStockMl = (value: number) =>
        value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
      const reservedMl = product.externalId
        ? Math.max(0, Number(crmReserved[product.externalId]) || 0)
        : 0;
      const message =
        `Você está tentando lançar ${formatStockMl(total)} ml, mas há apenas ${formatStockMl(availableMl)} ml disponíveis em estoque.` +
        (reservedMl > 0
          ? ` Desses, ${formatStockMl(reservedMl)} ml estão reservados para pedidos do CRM.`
          : "");
      lineIndexes.forEach((lineIndex) => {
        warnings[lineIndex] = message;
      });
    });

    return warnings;
  }

  function handleSaleVolumeChange(index: number, event: any) {
    const nextValue = Math.max(0, parseDecimal(event.target.value));
    const form = event.currentTarget.form as HTMLFormElement | null;

    if (saleVolumeTimerRef.current)
      window.clearTimeout(saleVolumeTimerRef.current);
    saleVolumeTimerRef.current = window.setTimeout(() => {
      setSaleVolumes((current) => {
        const next = [...current];
        next[index] = nextValue;
        return next;
      });
    }, 90);

    if (!form) return;
    if (stockWarningTimerRef.current)
      window.clearTimeout(stockWarningTimerRef.current);
    stockWarningTimerRef.current = window.setTimeout(() => {
      setStockWarnings(collectSaleStockWarnings(form, index, nextValue));
    }, 140);
  }

  function handleSaleProductChange() {
    const form = formRef.current;
    if (!form) return;
    if (stockWarningTimerRef.current)
      window.clearTimeout(stockWarningTimerRef.current);
    stockWarningTimerRef.current = window.setTimeout(() => {
      setStockWarnings(collectSaleStockWarnings(form));
    }, 80);
  }

  function commitPerfumePurchase(arrived: boolean) {
    const f = pendingPerfumeForm;
    if (!f) return;

    const supplier = (
      newSupplier ? String(f.newSupplier) : String(f.supplier)
    ).trim();
    const qty = Math.max(1, Math.round(Number(f.qty || 1)));
    const mlPerBottle = Math.max(0, Number(f.mlPerBottle) || 0);
    const total = Math.max(0, Number(f.total) || 0);
    const brand = String(f.brand || "").trim();
    const perfumeName = parseBottleMarker(f.productName).name.trim();
    const description = `${brand} ${perfumeName}`.trim();
    const purchaseInstallments =
      purchasePayment === "À prazo"
        ? Array.from({ length: purchaseInstallmentLines }, (_, index) => ({
            date: String(f["purchaseDue" + index] || ""),
            amount: Number(f["purchaseInstallment" + index] || 0),
          })).filter((installment) => installment.date || installment.amount)
        : [];

    set((state: D) => {
      const matchingProducts = perfumeRecords(state.products, brand, perfumeName);
      const chosenId = Number(f.perfumeProductId) || 0;
      const target =
        matchingProducts.find((product) => product.id === chosenId) ||
        perfumeTargetRecord(matchingProducts);

      const purchaseId = Math.max(
        Date.now(),
        state.purchases.reduce(
          (max, purchase) => Math.max(max, Number(purchase.id) || 0),
          0,
        ) + 1,
      );
      const purchase: B = {
        id: purchaseId,
        date: String(f.date),
        supplier,
        type: "Perfume",
        description,
        qty,
        mlPerBottle,
        total,
        arrivalStatus: "pending",
        perfumeBrand: brand,
        perfumeName,
        perfumeCategory: String(target?.category || f.category || "Designer"),
        perfumeGender: String(target?.gender || f.gender || "Unissex"),
        perfumeApc: String(f.apc) === "Sim",
        perfumeProductId: target?.id,
        payment: purchasePayment,
        paid: purchasePayment === "À prazo" ? 0 : total,
        dueDate: purchaseInstallments[0]?.date,
        installment: purchaseInstallments[0]?.amount,
        installments: purchaseInstallments,
      };

      const supplierAlreadyExists = state.suppliers.some(
        (name) => name.toLowerCase() === supplier.toLowerCase(),
      );
      const newSupplierType = newSupplier
        ? SUPPLIER_TYPES.includes(String(f.newSupplierType) as SupplierType)
          ? (String(f.newSupplierType) as SupplierType)
          : "Outros"
        : undefined;
      const brandAlreadyExists = state.brands.some(
        (item) =>
          item.localeCompare(brand, "pt-BR", { sensitivity: "base" }) === 0,
      );

      let nextState: D = {
        ...state,
        brands: brandAlreadyExists ? state.brands : [...state.brands, brand],
        purchases: [purchase, ...state.purchases],
        suppliers: supplierAlreadyExists
          ? state.suppliers
          : [...state.suppliers, supplier],
        supplierTypes:
          newSupplier && !supplierAlreadyExists
            ? {
                ...(state.supplierTypes || {}),
                [supplier]: newSupplierType || "Outros",
              }
            : state.supplierTypes,
        supplierDates:
          newSupplier && !supplierAlreadyExists
            ? {
                ...(state.supplierDates || {}),
                [supplier]: String(f.date || today()),
              }
            : state.supplierDates,
      };

      if (arrived) {
        nextState = receivePerfumePurchase(nextState, purchaseId);
      }
      return nextState;
    });

    setPendingPerfumeForm(null);
    close();
  }

  function submit(e: any) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    // Compras de perfume escolhem o cadastro pelo seletor; quando há mais de um
    // cadastro com o mesmo nome, a entrada vai para o do frasco mais recente.
    if (type === "purchase" && kind === "Perfume") {
      if (!String(f.brand || "").trim()) {
        void showAlert("Selecione a marca do perfume.");
        return;
      }
      if (!parseBottleMarker(f.productName).name.trim()) {
        void showAlert("Selecione o perfume ou cadastre um novo.");
        return;
      }
    }
    if (isSale && !isOldSale) {
      const missingFabio = Array.from({ length: lines }, (_, i) => i).find(
        (i) =>
          fabioLines[i] &&
          (!String(f["fabioName" + i] || "").trim() || !isFabioCostFilled(f["fabioCost" + i])),
      );
      if (missingFabio !== undefined) {
        void showAlert(
          `No perfume ${missingFabio + 1} (Perfume do Fábio), informe qual perfume é e o valor por ml a pagar ao Fábio (pode ser 0).`,
        );
        return;
      }
      const invalid = Array.from({ length: lines }, (_, i) =>
        String(f["productName" + i] || ""),
      ).find((typed, index) =>
        !fabioLines[index] &&
        !resolveSaleProduct(d.products, typed, {
          preferredId: existingSale?.items[index]?.productId,
          preferApc: Boolean(apcLines[index]),
        }),
      );
      if (invalid) {
        void showAlert(
          `O perfume “${invalid}” não foi encontrado no estoque. Selecione uma opção da busca.`,
        );
        return;
      }
      const formElement = e.currentTarget as HTMLFormElement;
      const submitStockWarnings = collectSaleStockWarnings(formElement);
      if (Object.keys(submitStockWarnings).length) {
        setStockWarnings(submitStockWarnings);
        const firstWarningIndex = Number(Object.keys(submitStockWarnings)[0]);
        const firstWarningInput = formElement.elements.namedItem(
          "ml" + firstWarningIndex,
        ) as HTMLInputElement | null;
        firstWarningInput?.focus();
        firstWarningInput?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
        return;
      }
      setStockWarnings({});

      const apcProducts = Array.from({ length: lines }, (_, i) => {
        if (!apcLines[i] || fabioLines[i]) return null;
        const typed = String(f["productName" + i] || "");
        return resolveSaleProduct(d.products, typed, {
          preferredId: existingSale?.items[i]?.productId,
          preferApc: true,
        });
      }).filter(Boolean) as P[];
      if (new Set(apcProducts.map((p) => p.id)).size !== apcProducts.length) {
        void showAlert("Só é possível vender um APC de cada perfume por pedido.");
        return;
      }
      const unavailable = apcProducts.find(
        (p) =>
          p.apc < 1 &&
          !existingSale?.items.some((i) => i.productId === p.id && i.isApc),
      );
      if (unavailable) {
        void showAlert(
          `O APC de ${unavailable.brand} ${unavailable.name} não está disponível.`,
        );
        return;
      }
    }
    if (type === "supplier") {
      const supplierName = String(f.name || "").trim();
      if (!supplierName) {
        void showAlert("Informe o nome do fornecedor.");
        return;
      }
      const duplicated = d.suppliers.some(
        (name, index) =>
          index !== modal!.id &&
          name.trim().toLowerCase() === supplierName.toLowerCase(),
      );
      if (duplicated) {
        void showAlert("Este fornecedor já está cadastrado.");
        return;
      }
    }
    if (type === "purchase" && kind === "Perfume") {
      setPendingPerfumeForm(f);
      return;
    }

    if (isSale && !isOldSale && !isMarketplace && !Number(f.clientId || 0)) {
      setSaleClientError("Selecione um cliente antes de salvar a venda.");
      return;
    }

    if (isSale && !isOldSale && !isMarketplace && !existingSale && !sellerIdRef.current) {
      setSellerPromptOpen(true);
      return;
    }

    set((x: D) => {
      if (type === "product") {
        const brand = String(f.brand || "").trim();
        const parsedName = parseBottleMarker(f.name);
        const baseProduct = mkP(
          { ...f, brand, name: parsedName.name },
          existingProduct?.id,
        );
        const typedBottleNumber = Math.max(
          1,
          Math.round(
            Number(f.bottleNumber) ||
              Number(existingProduct?.bottleNumber) ||
              parsedName.number ||
              1,
          ),
        );
        // Novo cadastro de um perfume que já existe (mesmo nome): continua a
        // numeração dos frascos em vez de começar de novo no frasco nº 1.
        const sameNameRecords = existingProduct
          ? []
          : x.products.filter(
              (item) =>
                normalizeSearch(productDisplayName(item)) ===
                normalizeSearch(`${brand} ${parsedName.name}`),
            );
        const highestExisting = highestBottleNumber(sameNameRecords);
        const bottleNumber =
          sameNameRecords.length && typedBottleNumber <= highestExisting
            ? highestExisting + 1
            : typedBottleNumber;
        const previousHistory = existingProduct?.bottleHistory?.length
          ? [...existingProduct.bottleHistory]
          : normalizeBottleHistory(existingProduct || {}, bottleNumber);
        const previousBottleNumber = Math.max(
          1,
          Number(existingProduct?.bottleNumber) || bottleNumber,
        );
        const reducingBottleNumber =
          Boolean(existingProduct) && bottleNumber < previousBottleNumber;
        const previousCurrentEntry = reducingBottleNumber
          ? previousHistory.find(
              (entry) => entry.number === previousBottleNumber,
            )
          : undefined;
        const historySource = reducingBottleNumber
          ? [
              ...previousHistory.filter(
                (entry) => entry.number < bottleNumber,
              ),
              {
                ...(previousCurrentEntry || {}),
                number: bottleNumber,
                assumedSold: false,
              },
            ]
          : previousHistory;
        const bottleHistory = normalizeBottleHistory(
          {
            ...(existingProduct || {}),
            bottleHistory: historySource,
          },
          bottleNumber,
        );
        let bottlePrices = existingProduct?.bottlePrices;
        if (typeof f.bottlePricesJson === "string" && f.bottlePricesJson) {
          try {
            const edited = JSON.parse(f.bottlePricesJson) as Record<string, Partial<BottlePrice>>;
            bottlePrices = undefined;
            Object.entries(edited).forEach(([number, price]) => {
              bottlePrices = setBottlePrice(bottlePrices, Number(number), price);
            });
          } catch {
            // Mantém os preços anteriores se o campo vier corrompido.
          }
        }
        const product: P = {
          ...baseProduct,
          name: parsedName.name,
          bottleNumber,
          bottleHistory,
          ...(bottlePrices ? { bottlePrices } : {}),
        };
        const brands = x.brands.includes(brand) ? x.brands : [...x.brands, brand];
        const sales =
          existingProduct && reducingBottleNumber
            ? x.sales.map((sale) => ({
                ...sale,
                items: sale.items.map((item) =>
                  item.productId === existingProduct.id &&
                  (item.bottleNumber || previousBottleNumber) ===
                    previousBottleNumber
                    ? { ...item, bottleNumber }
                    : item,
                ),
              }))
            : x.sales;
        return {
          ...x,
          brands,
          sales,
          products: existingProduct
            ? x.products.map((p) => (p.id === product.id ? product : p))
            : [...x.products, product],
        };
      }
      if (type === "supply")
        return {
          ...x,
          supplies: [
            ...x.supplies,
            {
              id: Date.now(),
              name: String(f.name),
              stock: Number(f.stock),
              unit: String(f.unit),
              min: 0,
              attachCost: String(f.attachCost) === "Sim",
              cost: Number(f.total) / (Number(f.stock) || 1),
              activeLotQty: Math.max(0, Number(f.stock) || 0),
            },
          ],
        };
      if (type === "client") {
        const c = mkC(f, addressCount, existingClient?.id);
        return {
          ...x,
          clients: existingClient
            ? x.clients.map((v) => (v.id === c.id ? c : v))
            : [...x.clients, c],
        };
      }
      if (type === "supplier") {
        const supplierName = String(f.name).trim();
        const supplierType = SUPPLIER_TYPES.includes(
          String(f.supplierType) as SupplierType,
        )
          ? (String(f.supplierType) as SupplierType)
          : "Outros";
        if (existingSupplier !== undefined && modal!.id !== undefined) {
          const supplierTypes = Object.fromEntries(
            Object.entries(x.supplierTypes || {}).filter(
              ([name]) => name !== existingSupplier,
            ),
          ) as Record<string, SupplierType>;
          const supplierDates = Object.fromEntries(
            Object.entries(x.supplierDates || {}).filter(
              ([name]) => name !== existingSupplier,
            ),
          ) as Record<string, string>;
          supplierTypes[supplierName] = supplierType;
          supplierDates[supplierName] =
            x.supplierDates?.[existingSupplier] || today();
          return {
            ...x,
            suppliers: x.suppliers.map((name, index) =>
              index === modal!.id ? supplierName : name,
            ),
            supplierTypes,
            supplierDates,
            purchases: x.purchases.map((purchase) =>
              purchase.supplier === existingSupplier
                ? { ...purchase, supplier: supplierName }
                : purchase,
            ),
          };
        }
        return {
          ...x,
          suppliers: [...x.suppliers, supplierName],
          supplierTypes: {
            ...(x.supplierTypes || {}),
            [supplierName]: supplierType,
          },
          supplierDates: {
            ...(x.supplierDates || {}),
            [supplierName]: today(),
          },
        };
      }
      if (isOldSale) {
        let clientId = Number(f.clientId);
        let clients = x.clients;
        if (newClient) {
          clientId = Date.now();
          const address = String(f.newAddress || "");
          clients = [
            ...clients,
            {
              id: clientId,
              name: String(f.newName),
              phone: formatClientPhone(f.newPhone),
              cpf: formatCpf(f.newCpf),
              cep: String(f.newCep || ""),
              number: String(f.newNumber || ""),
              complement: String(f.newComplement || ""),
              date: String(f.date),
              addresses: address
                ? [{
                    label: "Principal",
                    value: address,
                    complement: String(f.newComplement || ""),
                  }]
                : [],
            },
          ];
        }
        const installments = Array.from(
          { length: installmentLines },
          (_, index) => ({
            date: String(f["due" + index] || ""),
            amount: Number(f["installment" + index] || 0),
          }),
        ).filter((installment) => installment.date || installment.amount);
        const sale: V = {
          id: x.sales.reduce((max, current) => Math.max(max, current.id), 0) + 1,
          date: String(f.date),
          clientId,
          items: [],
          total: Number(f.total),
          paid: 0,
          payment: "À prazo",
          description: String(f.description || "Venda antiga"),
          dueDate: installments[0]?.date,
          installment: installments[0]?.amount,
          installments,
          prepared: true,
          sent: true,
          status: "active",
          channel: "direct",
          historical: true,
        };
        return { ...x, clients, sales: [sale, ...x.sales] };
      }
      if (type === "purchase") {
        const supplier = (newSupplier
            ? String(f.newSupplier)
            : String(f.supplier)).trim(),
          qty = Number(f.qty || 1),
          bottleQty = Math.max(1, Math.round(qty || 1)),
          mlPerBottle = kind === "Perfume" ? Number(f.mlPerBottle) : undefined,
          total = Number(f.total),
          brand = String(f.brand || "").trim(),
          cleanProductName =
            kind === "Perfume"
              ? parseBottleMarker(f.productName).name
              : "",
          description =
            kind === "Perfume"
              ? `${brand} ${cleanProductName}`.trim()
              : String(f.description);
        const purchaseId = Date.now();
        const existingPerfume =
          kind === "Perfume"
            ? x.products.find(
                (p) =>
                  perfumeIdentity(p.brand, p.name) ===
                  perfumeIdentity(brand, cleanProductName),
              )
            : undefined;
        const startingBottleNumber = Math.max(
          0,
          Number(existingPerfume?.bottleNumber) || 0,
        );
        const bottleNumbers =
          kind === "Perfume"
            ? Array.from(
                { length: bottleQty },
                (_, index) => startingBottleNumber + index + 1,
              )
            : undefined;
        const purchaseInstallments =
          purchasePayment === "À prazo"
            ? Array.from({ length: purchaseInstallmentLines }, (_, index) => ({
                date: String(f["purchaseDue" + index] || ""),
                amount: Number(f["purchaseInstallment" + index] || 0),
              })).filter((installment) => installment.date || installment.amount)
            : [];
        const purchase: B = {
          id: purchaseId,
          date: String(f.date),
          supplier,
          type: kind,
          description,
          qty,
          mlPerBottle,
          total,
          bottleNumbers,
          attachCost:
            kind === "Suprimento / insumo"
              ? String(f.attachCost) === "Sim"
              : false,
          payment: purchasePayment,
          paid: purchasePayment === "À prazo" ? 0 : total,
          dueDate: purchaseInstallments[0]?.date,
          installment: purchaseInstallments[0]?.amount,
          installments: purchaseInstallments,
        };
        let products = x.products,
          supplies = x.supplies,
          brands = x.brands;
        if (kind === "Perfume") {
          const volume = qty * (mlPerBottle || 0),
            found = existingPerfume,
            newBottleHistory = (bottleNumbers || []).map((number) => ({
              number,
              date: String(f.date),
              purchaseId,
              ml: mlPerBottle,
            }));
          products = found
            ? x.products.map((p) =>
                p.id === found.id
                  ? {
                      ...p,
                      name: parseBottleMarker(p.name).name,
                      stock: p.stock + volume,
                      cost:
                        (p.cost * p.stock + total) / (p.stock + volume || 1),
                      apc: String(f.apc) === "Sim" ? 1 : Math.min(1, p.apc),
                      bottleNumber:
                        bottleNumbers?.[bottleNumbers.length - 1] ||
                        p.bottleNumber ||
                        1,
                      bottleHistory: [
                        ...(p.bottleHistory || normalizeBottleHistory(p, p.bottleNumber || 1)),
                        ...newBottleHistory,
                      ],
                    }
                  : p,
              )
            : [
                ...x.products,
                {
                  id: Date.now() + 1,
                  brand,
                  name: cleanProductName,
                  category: String(f.category),
                  gender: String(f.gender),
                  stock: volume,
                  min: 0,
                  cost: total / (volume || 1),
                  apc: String(f.apc) === "Sim" ? 1 : 0,
                  bottleNumber:
                    bottleNumbers?.[bottleNumbers.length - 1] || bottleQty,
                  bottleHistory: newBottleHistory,
                },
              ];
          brands = x.brands.includes(brand) ? x.brands : [...x.brands, brand];
        } else if (kind === "Suprimento / insumo") {
          const found = x.supplies.find(
            (s) => s.name.toLowerCase() === description.toLowerCase(),
          );
          const unitCost = total / (qty || 1);
          supplies = found
            ? x.supplies.map((s) => {
                if (s.id !== found.id) return s;
                const current = activateNextSupplyLot(s);
                const attachCost = String(f.attachCost) === "Sim";
                if (current.stock > 0) {
                  return {
                    ...current,
                    attachCost,
                    pendingLots: [
                      ...(current.pendingLots || []),
                      {
                        purchaseId: purchase.id,
                        qty,
                        cost: unitCost,
                        unit: String(f.unit || current.unit),
                      },
                    ],
                  };
                }
                return {
                  ...current,
                  stock: qty,
                  unit: String(f.unit || current.unit),
                  attachCost,
                  cost: unitCost,
                  activeLotQty: qty,
                  activeLotPurchaseId: purchase.id,
                };
              })
            : [
                ...x.supplies,
                {
                  id: Date.now() + 1,
                  name: description,
                  stock: qty,
                  unit: String(f.unit),
                  min: 0,
                  attachCost: String(f.attachCost) === "Sim",
                  cost: unitCost,
                  activeLotQty: qty,
                  activeLotPurchaseId: purchase.id,
                  pendingLots: [],
                },
              ];
        }
        const supplierAlreadyExists = x.suppliers.some(
          (name) => name.toLowerCase() === supplier.toLowerCase(),
        );
        const newSupplierType = newSupplier
          ? SUPPLIER_TYPES.includes(String(f.newSupplierType) as SupplierType)
            ? (String(f.newSupplierType) as SupplierType)
            : "Outros"
          : undefined;
        return {
          ...x,
          products,
          supplies,
          brands,
          purchases: [purchase, ...x.purchases],
          suppliers: supplierAlreadyExists
            ? x.suppliers
            : [...x.suppliers, supplier],
          supplierTypes:
            newSupplier && !supplierAlreadyExists
              ? {
                  ...(x.supplierTypes || {}),
                  [supplier]: newSupplierType || "Outros",
                }
              : x.supplierTypes,
          supplierDates:
            newSupplier && !supplierAlreadyExists
              ? {
                  ...(x.supplierDates || {}),
                  [supplier]: String(f.date || today()),
                }
              : x.supplierDates,
        };
      }
      const typedClientName = isMarketplace
        ? String(f.marketplaceCustomer || "").trim()
        : "";
      const selectedDirectClientId = Number(f.clientId || 0);
      const matchedClient = isMarketplace
        ? x.clients.find(
            (client) =>
              client.name.trim().toLowerCase() === typedClientName.toLowerCase(),
          )
        : x.clients.find((client) => client.id === selectedDirectClientId);
      let clientId = matchedClient?.id || selectedDirectClientId || 0,
        clients = x.clients;

      if (isMarketplace && typedClientName) {
        const marketplaceLeadSource: LeadSource =
          String(f.marketplace) === "Shopee" ? "Shopee" : "TikTok";
        if (matchedClient) {
          if (!matchedClient.leadSource) {
            clients = clients.map((client) =>
              client.id === matchedClient.id
                ? { ...client, leadSource: marketplaceLeadSource }
                : client,
            );
          }
        } else {
          clientId = Date.now();
          clients = [
            ...clients,
            {
              id: clientId,
              name: typedClientName,
              phone: "",
              cpf: "",
              cep: "",
              number: "",
              complement: "",
              district: "",
              city: "",
              state: "",
              leadSource: marketplaceLeadSource,
              date: String(f.date),
              addresses: [],
            },
          ];
        }
      }

      if (newClient && !isMarketplace) {
        clientId = Date.now();
        const address = String(f.newAddress || "");
        clients = [
          ...clients,
          {
            id: clientId,
            name: String(f.newName),
            phone: formatClientPhone(f.newPhone),
            cpf: formatCpf(f.newCpf),
            cep: String(f.newCep || ""),
            number: String(f.newNumber || ""),
            complement: String(f.newComplement || ""),
            district: String(f.newDistrict || ""),
            city: String(f.newCity || ""),
            state: String(f.newState || ""),
            leadSource: MANUAL_LEAD_SOURCES.includes(String(f.newLeadSource) as LeadSource)
              ? (String(f.newLeadSource) as LeadSource)
              : undefined,
            date: String(f.date),
            addresses: address ? [{
              label: "Principal",
              value: address,
              complement: String(f.newComplement || ""),
              district: String(f.newDistrict || ""),
              city: String(f.newCity || ""),
              state: String(f.newState || ""),
            }] : [],
          },
        ];
      }
      const currentCustomerName = (
        newClient && !isMarketplace ? String(f.newName || "") : typedClientName
      )
        .trim()
        .toLowerCase();
      const pendingPreparationSale = !existingSale
        ? x.sales.find((pendingSale) => {
            if (
              pendingSale.status === "cancelled" ||
              pendingSale.prepared ||
              isHistoricalSale(pendingSale)
            )
              return false;
            if (isMarketplaceSale(pendingSale) !== isMarketplace) return false;
            if (
              isMarketplace &&
              pendingSale.marketplace !== String(f.marketplace)
            )
              return false;
            if (clientId && pendingSale.clientId) {
              return pendingSale.clientId === clientId;
            }
            return (
              saleCustomer(pendingSale, x).trim().toLowerCase() ===
              currentCustomerName
            );
          })
        : undefined;
      const inheritedPreparationStatus = pendingPreparationSale
        ? getPreparationStatus(pendingPreparationSale)
        : undefined;

      const items = Array.from({ length: lines }, (_, i): L => {
        if (fabioLines[i]) {
          return {
            productId: FABIO_PRODUCT_ID,
            ml: parseDecimal(f["ml" + i]),
            isApc: false,
            unitCost: Math.max(0, parseDecimal(String(f["fabioCost" + i] ?? "").trim().replace(/^R\$\s*/i, ""))),
            bottleNumber: 1,
            fabioPerfume: String(f["fabioName" + i] || "").trim().slice(0, 160),
          };
        }
        const typed = String(f["productName" + i] || "");
        const product = resolveSaleProduct(x.products, typed, {
          preferredId: existingSale?.items[i]?.productId,
          preferApc: Boolean(apcLines[i]),
        });
        return {
          productId: product?.id || Number(f["product" + i]),
          ml: parseDecimal(f["ml" + i]),
          isApc: Boolean(apcLines[i]),
          unitCost: existingSale?.items[i]?.unitCost ?? product?.cost ?? 0,
          bottleNumber:
            existingSale?.items[i]?.bottleNumber ??
            product?.bottleNumber ??
            1,
          // Mantém o preço combinado (pedidos do CRM) ao editar o mesmo item.
          unitPrice:
            existingSale?.items[i]?.productId === product?.id
              ? existingSale?.items[i]?.unitPrice
              : undefined,
        };
      });
      const installments =
        pay === "À prazo"
          ? Array.from({ length: installmentLines }, (_, i) => ({
              date: String(f["due" + i] || ""),
              amount: Number(f["installment" + i] || 0),
            })).filter((p) => p.date || p.amount)
          : [];
      const sale: V = {
        ...existingSale,
        id:
          existingSale?.id ||
          x.sales.reduce((max, current) => Math.max(max, current.id), 0) + 1,
        date: String(f.date),
        clientId,
        customerName: isMarketplace ? typedClientName : undefined,
        items,
        total: Number(f.total),
        paid: Number(f.paid),
        payment: pay,
        paymentNote: pay === "Outro" ? String(f.other) : undefined,
        discountReason: isMarketplace
          ? existingSale?.discountReason
          : String(f.discountReason || "").trim().slice(0, 200) || undefined,
        dueDate: installments[0]?.date,
        installment: installments[0]?.amount,
        installments,
        prepared: existingSale?.prepared || false,
        sent: existingSale?.sent || false,
        preparationStatus:
          existingSale?.preparationStatus || inheritedPreparationStatus,
        accumulatingDecants:
          existingSale?.accumulatingDecants ||
          inheritedPreparationStatus === "accumulating",
        status: existingSale?.status || "active",
        sellerId: isMarketplace
          ? undefined
          : existingSale?.sellerId ||
            sellerIdRef.current ||
            selectedSellerId ||
            undefined,
        expenses: existingSale?.expenses || 0,
        supplyOverrides,
        channel: isMarketplace ? "marketplace" : "direct",
        marketplace: isMarketplace
          ? (String(f.marketplace) as "TikTok Shop" | "Shopee")
          : undefined,
        marketplaceFee: isMarketplace ? Number(f.marketplaceFee || 0) : 0,
        shippingCost:
          shippingPaidBy === "DAF" ? parseDecimal(f.shippingCost) : 0,
        shippingPaidBy: shippingPaidBy === "DAF" ? "daf" : "client",
        shippingMethod: isMarketplace
          ? ((String(f.marketplace) || existingSale?.marketplace || "TikTok Shop") as V["shippingMethod"])
          : deliveryMethod === "Correios"
            ? ((correiosDeliveryMethod || "Correios") as V["shippingMethod"])
            : ((deliveryMethod || existingSale?.shippingMethod) as V["shippingMethod"]),
      };
      const products = x.products.map((p) => {
        const restored =
            existingSale?.items
              .filter((i) => i.productId === p.id)
              .reduce((n, i) => n + i.ml, 0) || 0,
          newQty = items
            .filter((i) => i.productId === p.id)
            .reduce((n, i) => n + i.ml, 0);
        const restoredApc = existingSale?.items.some(
          (i) => i.productId === p.id && i.isApc,
        )
          ? 1
          : 0;
        const soldApc = items.some((i) => i.productId === p.id && i.isApc)
          ? 1
          : 0;
        return {
          ...p,
          stock: Math.max(0, p.stock + restored - newQty),
          apc: Math.max(0, Math.min(1, p.apc + restoredApc - soldApc)),
        };
      });
      let supplies = x.supplies;
      if (existingSale && existingSale.status !== "cancelled") {
        supplies = moveSupplyStock(supplies, existingSale, 1);
      }
      supplies = moveSupplyStock(supplies, sale, -1);
      return syncFabioPayable(
        {
          ...x,
          clients,
          sales: existingSale
            ? x.sales.map((v) => (v.id === sale.id ? sale : v))
            : [sale, ...x.sales],
          products,
          supplies,
        },
        sale.id,
      );
    });
    close();
  }
  const pendingArrivalMatch = pendingPerfumeForm
    ? d.products.find(
        (product) =>
          perfumeIdentity(product.brand, product.name) ===
          perfumeIdentity(
            pendingPerfumeForm.brand,
            parseBottleMarker(pendingPerfumeForm.productName).name,
          ),
      )
    : undefined;
  const pendingArrivalName = pendingPerfumeForm
    ? `${String(pendingPerfumeForm.brand || "").trim()} ${parseBottleMarker(
        pendingPerfumeForm.productName,
      ).name}`.trim()
    : "";

  const title = isSale
    ? isOldSale
      ? "Cadastrar venda antiga a receber"
      : existingSale
      ? "Editar venda"
      : isMarketplace
        ? "Lançar venda Marketplace"
        : "Lançar venda"
    : type === "client"
      ? existingClient
        ? "Editar cliente"
        : "Cadastrar cliente"
      : type === "supplier"
        ? existingSupplier !== undefined
          ? "Editar fornecedor"
          : "Cadastrar fornecedor"
      : type === "product"
        ? existingProduct
          ? "Editar perfume"
          : "Cadastrar perfume"
        : type === "supply"
          ? "Cadastrar suprimento/insumo"
          : "Registrar compra/despesa";
  return (
    <div className={isSale ? "overlay saleRecordOverlay" : "overlay"}>
      <form
        ref={formRef}
        onSubmit={submit}
        className={isSale ? "recordForm saleRecordForm" : "recordForm"}
      >
        <header>
          <div>
            <small>{modal!.id ? "EDIÇÃO" : "NOVO REGISTRO"}</small>
            <h2>{title}</h2>
          </div>
          <button type="button" onClick={close}>
            <X />
          </button>
        </header>
        {isOldSale ? (
          <>
            <label className="check">
              <input
                type="checkbox"
                onChange={(event) => setNewClient(event.target.checked)}
              />
              Cadastrar cliente nesta venda
            </label>
            {newClient ? (
              <>
                <div className="row three">
                  <Field n="newName" l="Nome" />
                  <Field
                    n="newPhone"
                    l="WhatsApp (opcional)"
                    required={false}
                    formatter={formatClientPhone}
                    inputMode="tel"
                  />
                  <Field
                    n="newCpf"
                    l="CPF (opcional)"
                    required={false}
                    formatter={formatCpf}
                    inputMode="numeric"
                    maxLength={14}
                  />
                </div>
                <div className="clientSaleAddressRow">
                  <Field n="newAddress" l="Endereço (opcional)" required={false} />
                  <Field n="newCep" l="CEP (opcional)" required={false} />
                  <Field n="newNumber" l="Número (opcional)" required={false} />
                  <Field
                    n="newComplement"
                    l="Complemento (opcional)"
                    p="Apto, bloco, sala..."
                    required={false}
                  />
                </div>
                <Select
                  n="newLeadSource"
                  l="Origem do lead / Grupo"
                  o={MANUAL_LEAD_SOURCES.map((source) => [source, source])}
                />
              </>
            ) : (
              <Select n="clientId" l="Cliente" o={d.clients.map((client) => [client.id, client.name])} />
            )}
            <div className="row">
              <Field n="date" l="Data da venda antiga" t="date" v={today()} />
              <Field
                n="total"
                l="Valor da venda"
                t="number"
                onChange={(event) =>
                  setSaleAmounts((current) => ({ ...current, total: Number(event.target.value) }))
                }
              />
            </div>
            <Field n="description" l="Do que se trata a venda" />
            <div className="installmentSummary">
              <span>Total a distribuir <b>{brl(saleAmounts.total)}</b></span>
              <span>{installmentLines} parcela(s)</span>
            </div>
            {Array.from({ length: installmentLines }, (_, index) => (
              <div className="row installmentRow" key={index}>
                <Field n={"due" + index} l={`Data da parcela ${index + 1}`} t="date" />
                <Field
                  n={"installment" + index}
                  l={`Valor da parcela ${index + 1}`}
                  t="number"
                  v={(saleAmounts.total / installmentLines).toFixed(2)}
                />
              </div>
            ))}
            <div className="installmentActions">
              <button type="button" className="add" onClick={() => setInstallmentLines((count) => count + 1)}>
                <Plus /> Adicionar nova parcela
              </button>
              {installmentLines > 1 ? (
                <button
                  type="button"
                  className="removeInstallmentButton"
                  onClick={() =>
                    setInstallmentLines((count) => Math.max(1, count - 1))
                  }
                >
                  <Trash2 /> Remover última parcela
                </button>
              ) : null}
            </div>
          </>
        ) : isSale ? (
          <>
            {isMarketplace ? (
              <div className="marketplaceFields">
                <Choices
                  name="marketplace"
                  label="Onde foi feita a venda?"
                  a={["TikTok Shop", "Shopee"]}
                  v={existingSale?.marketplace || "TikTok Shop"}
                />
                <Field
                  n="marketplaceFee"
                  l="Taxa descontada da venda (R$)"
                  t="number"
                  v={existingSale?.marketplaceFee || 0}
                />
              </div>
            ) : null}
            {isMarketplace ? (
              <Field
                n="marketplaceCustomer"
                l="Cliente"
                p="Escreva o nome da pessoa"
                v={existingSale ? saleCustomer(existingSale, d) : ""}
              />
            ) : (
              <div className="saleClientSelectionBlock">
                <input type="hidden" name="clientId" value={saleClientId || ""} />
                <SaleClientPicker
                  clients={d.clients}
                  selectedId={saleClientId}
                  onSelect={(id) => {
                    setSaleClientId(id);
                    setSaleClientError("");
                  }}
                  onNewClient={openNewSaleClient}
                />
                <button
                  type="button"
                  className="secondary saleNewClientButton"
                  onClick={openNewSaleClient}
                >
                  <Plus /> Cadastrar novo cliente
                </button>
                {saleClientError ? (
                  <small className="saleClientError" role="alert">
                    {saleClientError}
                  </small>
                ) : null}
              </div>
            )}{" "}
            {Array.from({ length: lines }, (_, i) => (
              <div className={"row item" + (fabioLines[i] ? " fabioItem" : "")} key={i}>
                {fabioLines[i] ? (
                  <div className="fabioPerfumeFields">
                    <label>
                      <span>Perfume {i + 1} · Perfume do Fábio</span>
                      <input
                        name={"fabioName" + i}
                        defaultValue={existingSale?.items[i]?.fabioPerfume || ""}
                        placeholder="Qual perfume do Fábio?"
                        maxLength={160}
                        required
                      />
                    </label>
                    <label>
                      <span>Valor por ml ao Fábio (R$)</span>
                      <input
                        name={"fabioCost" + i}
                        inputMode="decimal"
                        defaultValue={
                          existingSale?.items[i] && isFabioItem(existingSale.items[i])
                            ? String(existingSale.items[i].unitCost ?? "")
                            : ""
                        }
                        placeholder="Ex.: 10 (ou 0)"
                        required
                      />
                    </label>
                    <button
                      type="button"
                      className="fabioSwitchBack"
                      onClick={() =>
                        setFabioLines((current) => {
                          const next = [...current];
                          next[i] = false;
                          return next;
                        })
                      }
                    >
                      Trocar por perfume da DAF
                    </button>
                  </div>
                ) : (
                  <ProductSearch
                    index={i}
                    products={saleSelectableProducts}
                    value={existingSale?.items[i]?.productId}
                    onChange={handleSaleProductChange}
                    onSelectFabio={() => {
                      setFabioLines((current) => {
                        const next = [...current];
                        next[i] = true;
                        return next;
                      });
                      setApcLines((current) => {
                        const next = [...current];
                        next[i] = false;
                        return next;
                      });
                    }}
                  />
                )}
                <div className="volumeApc">
                  <div className="saleVolumeField">
                    <Field
                      n={"ml" + i}
                      l="Volume (ml)"
                      decimalOnly
                      v={existingSale?.items[i]?.ml}
                      onChange={(event) =>
                        handleSaleVolumeChange(i, event)
                      }
                    />
                    {stockWarnings[i] ? (
                      <div className="saleStockWarning" role="alert">
                        <b>Volume indisponível</b>
                        <span>{stockWarnings[i]}</span>
                      </div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className={apcLines[i] ? "apcButton active" : "apcButton"}
                    aria-pressed={Boolean(apcLines[i])}
                    disabled={Boolean(fabioLines[i])}
                    hidden={Boolean(fabioLines[i])}
                    onClick={() =>
                      setApcLines((current) => {
                        const next = [...current];
                        next[i] = !next[i];
                        return next;
                      })
                    }
                  >
                    APC
                  </button>
                </div>
              </div>
            ))}
            <div className="saleItemActions">
    <button
      type="button"
      className="add"
      onClick={() => setLines((n) => n + 1)}
    >
      <Plus />
      Adicionar outro perfume
    </button>
    {lines > 1 ? (
      <button
        type="button"
        className="removeSaleItem"
        onClick={() => {
          setLines((n) => Math.max(1, n - 1));
          setApcLines((current) => current.slice(0, -1));
          setFabioLines((current) => current.slice(0, lines - 1));
          setSaleVolumes((current) => current.slice(0, -1));
        }}
      >
        <Trash2 />
        Excluir perfume
      </button>
    ) : null}
  </div>
            <SaleSupplyPicker
              items={saleSupplyItems}
              supplies={d.supplies}
              overrides={supplyOverrides}
              setOverrides={setSupplyOverrides}
            />
            <div className="row">
              <Field
                n="date"
                l="Data da venda"
                t="date"
                v={existingSale?.date || today()}
              />
              <Field
                n="total"
                l="Valor total"
                t="number"
                v={existingSale?.total}
                onChange={(e) =>
                  scheduleSaleAmount("total", Number(e.target.value))
                }
              />
            </div>
            <Field
              n="paid"
              l="Valor recebido"
              t="number"
              v={existingSale?.paid}
              onChange={(e) =>
                scheduleSaleAmount("paid", Number(e.target.value))
              }
            />
            {!isMarketplace ? (
              <Field
                n="discountReason"
                l="Motivo do desconto (opcional)"
                p="Ex.: cliente recorrente, kit, queima de estoque"
                v={existingSale?.discountReason}
                required={false}
                maxLength={200}
              />
            ) : null}
            {isMarketplace ? (
              <div className="fixedPayment">
                <span>Forma de pagamento</span>
                <b>À prazo</b>
              </div>
            ) : (
              <Choices
                label="Forma de pagamento"
                a={["Pix", "Cartão de Crédito", "À prazo", "Outro"]}
                v={pay}
                set={setPay}
              />
            )}
            {pay === "À prazo" ? (
              <>
                <div className="installmentSummary">
                  <span>
                    Restante a pagar{" "}
                    <b>
                      {brl(Math.max(0, saleAmounts.total - saleAmounts.paid))}
                    </b>
                  </span>
                  <span>
                    {installmentLines} parcela(s) de{" "}
                    <b>
                      {brl(
                        Math.max(0, saleAmounts.total - saleAmounts.paid) /
                          installmentLines,
                      )}
                    </b>
                  </span>
                </div>
                {Array.from({ length: installmentLines }, (_, i) => (
                  <div className="row installmentRow" key={i}>
                    <Field
                      n={"due" + i}
                      l={`Data da parcela ${i + 1}`}
                      t="date"
                      v={existingInstallments[i]?.date}
                    />
                    <label>
                      <span>{`Valor da parcela ${i + 1}`}</span>
                      <input
                        name={"installment" + i}
                        type="number"
                        step="0.01"
                        readOnly
                        value={(
                          Math.max(0, saleAmounts.total - saleAmounts.paid) /
                          installmentLines
                        ).toFixed(2)}
                      />
                    </label>
                  </div>
                ))}
                <div className="installmentActions">
                  <button
                    type="button"
                    className="add"
                    onClick={() => setInstallmentLines((n) => n + 1)}
                  >
                    <Plus />
                    Adicionar nova parcela
                  </button>
                  {installmentLines > 1 ? (
                    <button
                      type="button"
                      className="removeInstallmentButton"
                      onClick={() =>
                        setInstallmentLines((count) => Math.max(1, count - 1))
                      }
                    >
                      <Trash2 />
                      Remover última parcela
                    </button>
                  ) : null}
                </div>
              </>
            ) : null}
            {pay === "Outro" ? (
              <Field
                n="other"
                l="Descrição do item sem custo"
                v={
                  existingSale?.paymentNote ||
                  (!standardPayments.includes(existingSale?.payment || "")
                    ? existingSale?.payment
                    : "")
                }
              />
            ) : null}
            {!isMarketplace ? (
              <div className="saleDeliveryQuestionnaire">
                <div className="saleDeliveryQuestionnaireHead">
                  <span>Informações de entrega</span>
                  <small>
                    Defina agora como este pedido será entregue. Essa informação
                    seguirá com o pedido até o Controle de envios.
                  </small>
                </div>
                <label>
                  <span>Forma de entrega</span>
                  <SysSelect
                    name="shippingMethod"
                    value={deliveryMethod}
                    onChange={(event) => {
                      const value = event.target.value;
                      setDeliveryMethod(value);
                      if (value !== "Correios") setCorreiosDeliveryMethod("");
                    }}
                    required
                  >
                    <option value="">Selecione...</option>
                    <option value="Correios">Correios</option>
                    <option value="Loggi">Loggi</option>
                    <option value="Jadlog">Jadlog</option>
                    <option value="Uber/Pessoalmente">Uber/Pessoalmente</option>
                    <option value="À definir">À definir</option>
                  </SysSelect>
                </label>
                {deliveryMethod === "Correios" ? (
                  <label>
                    <span>Modalidade dos Correios</span>
                    <SysSelect
                      value={correiosDeliveryMethod}
                      onChange={(event) =>
                        setCorreiosDeliveryMethod(event.target.value)
                      }
                      required
                    >
                      <option value="">Selecione...</option>
                      <option value="Correios Sedex">Sedex</option>
                      <option value="Correios PAC">PAC</option>
                      <option value="Correios Mini">Mini Envios</option>
                    </SysSelect>
                  </label>
                ) : null}
                <div className="shippingCostBox saleDeliveryFreight">
                  <Choices
                    label="Frete pago pelo"
                    a={["Cliente", "DAF"]}
                    v={shippingPaidBy}
                    set={(value) =>
                      setShippingPaidBy(value as "Cliente" | "DAF")
                    }
                  />
                  {shippingPaidBy === "DAF" ? (
                    <Field
                      n="shippingCost"
                      l="Valor do frete (R$)"
                      t="number"
                      v={existingSale?.shippingCost || 0}
                    />
                  ) : null}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
        {type === "product" ? (
          <ProductFields
            product={existingProduct}
            brands={d.brands}
            onAddBrand={addBrandFromForm}
          />
        ) : null}
        {type === "supply" ? (
          <>
            <Field n="name" l="Suprimento/insumo" />
            <div className="row three">
              <Field
                n="stock"
                l="Quantidade"
                t="number"
                onChange={(e) =>
                  setSupplyCalc((current) => ({
                    ...current,
                    qty: Number(e.target.value),
                  }))
                }
              />
              <Field n="unit" l="Unidade" p="un., caixas..." />
              <Field
                n="total"
                l="Valor pago"
                t="number"
                onChange={(e) =>
                  setSupplyCalc((current) => ({
                    ...current,
                    total: Number(e.target.value),
                  }))
                }
              />
            </div>
            <div className="calculated">
              Preço pago por unidade
              <b>{brl(supplyCalc.total / (supplyCalc.qty || 1))}</b>
            </div>
            <Choices
              name="attachCost"
              label="Atrelar custo na venda?"
              a={["Sim", "Não"]}
              v="Não"
            />
          </>
        ) : null}
        {type === "purchase" ? (
          <>
            <label className="check">
              <input
                type="checkbox"
                onChange={(e) => setNewSupplier(e.target.checked)}
              />
              Cadastrar fornecedor novo
            </label>
            {newSupplier ? (
              <>
                <Field n="newSupplier" l="Novo fornecedor" />
                <Choices
                  name="newSupplierType"
                  label="Tipo de fornecedor"
                  a={SUPPLIER_TYPES}
                  v="Outros"
                />
              </>
            ) : (
              <Select
                n="supplier"
                l="Fornecedor cadastrado"
                o={d.suppliers.map((s) => [s, s])}
              />
            )}
            <Field n="date" l="Data da compra" t="date" v={today()} />
            <Choices
              label="Item comprado"
              a={["Perfume", "Suprimento / insumo", "Outro"]}
              v={kind}
              set={setKind}
            />
            {kind === "Perfume" ? (
              <>
                <PurchasePerfumePicker
                  products={d.products}
                  brands={d.brands}
                  onAddBrand={addBrandFromForm}
                  qty={purchaseCalc.qty}
                />
                <Choices name="apc" label="Este frasco tem APC?" a={["Sim", "Não"]} v="Sim" />
                <div className="row three">
                  <Field
                    n="qty"
                    l="Quantidade de frascos"
                    t="number"
                    onChange={(e) =>
                      setPurchaseCalc((v) => ({
                        ...v,
                        qty: Number(e.target.value),
                      }))
                    }
                  />
                  <Field
                    n="mlPerBottle"
                    l="ml por frasco"
                    t="number"
                    onChange={(e) =>
                      setPurchaseCalc((v) => ({
                        ...v,
                        ml: Number(e.target.value),
                      }))
                    }
                  />
                  <Field
                    n="total"
                    l="Valor total"
                    t="number"
                    onChange={(e) => {
                      const total = Number(e.target.value);
                      setPurchaseCalc((v) => ({
                        ...v,
                        total,
                      }));
                      setPurchaseTotal(total);
                    }}
                  />
                </div>
                <div className="calculated">
                  Custo calculado por ml{" "}
                  <b>
                    {brl(
                      purchaseCalc.total /
                        (purchaseCalc.qty * purchaseCalc.ml || 1),
                    )}
                  </b>
                </div>
              </>
            ) : kind === "Suprimento / insumo" ? (
              <>
                <label>
                  <span>Suprimento / insumo</span>
                  <ComboInput
                    name="description"
                    options={d.supplies.map((supply) => supply.name)}
                    placeholder="Selecione um existente ou digite um novo"
                    required
                  />
                </label>
                <div className="row three">
                  <Field n="qty" l="Quantidade" t="number" />
                  <Field n="unit" l="Unidade" p="un., caixas..." />
                  <Field
                    n="total"
                    l="Valor total"
                    t="number"
                    onChange={(event) => setPurchaseTotal(Number(event.target.value))}
                  />
                </div>
                <Choices
                  name="attachCost"
                  label="Atrelar custo na venda?"
                  a={["Sim", "Não"]}
                  v="Não"
                />
              </>
            ) : (
              <>
                <Field n="description" l="Especifique a compra/despesa" />
                <Field
                  n="total"
                  l="Valor total"
                  t="number"
                  onChange={(event) => setPurchaseTotal(Number(event.target.value))}
                />
                <input type="hidden" name="qty" value="1" />
              </>
            )}
            <div className="purchasePaymentBlock">
              <Choices
                label="Forma de pagamento"
                a={["À vista", "À prazo"]}
                v={purchasePayment}
                set={(value) =>
                  setPurchasePayment(value as "À vista" | "À prazo")
                }
              />
              {purchasePayment === "À prazo" ? (
                <>
                  <div className="installmentSummary">
                    <span>
                      Total a pagar <b>{brl(Math.max(0, purchaseTotal))}</b>
                    </span>
                    <span>
                      {purchaseInstallmentLines} parcela(s) de{" "}
                      <b>
                        {brl(
                          Math.max(0, purchaseTotal) /
                            Math.max(1, purchaseInstallmentLines),
                        )}
                      </b>
                    </span>
                  </div>
                  {Array.from(
                    { length: purchaseInstallmentLines },
                    (_, index) => (
                      <div className="row installmentRow" key={index}>
                        <Field
                          n={"purchaseDue" + index}
                          l={`Data da parcela ${index + 1}`}
                          t="date"
                        />
                        <label>
                          <span>{`Valor da parcela ${index + 1}`}</span>
                          <input
                            name={"purchaseInstallment" + index}
                            type="number"
                            step="0.01"
                            readOnly
                            value={(
                              Math.max(0, purchaseTotal) /
                              Math.max(1, purchaseInstallmentLines)
                            ).toFixed(2)}
                          />
                        </label>
                      </div>
                    ),
                  )}
                  <div className="installmentActions">
                    <button
                      type="button"
                      className="add"
                      onClick={() =>
                        setPurchaseInstallmentLines((count) => count + 1)
                      }
                    >
                      <Plus /> Adicionar nova parcela
                    </button>
                    {purchaseInstallmentLines > 1 ? (
                      <button
                        type="button"
                        className="removeInstallmentButton"
                        onClick={() =>
                          setPurchaseInstallmentLines((count) =>
                            Math.max(1, count - 1),
                          )
                        }
                      >
                        <Trash2 /> Remover última parcela
                      </button>
                    ) : null}
                  </div>
                </>
              ) : null}
            </div>
          </>
        ) : null}
        {type === "client" ? (
          <>
            <div className="row">
              <label>
                <span>Nome completo</span>
                <input
                  name="name"
                  value={clientDraft.name}
                  onChange={(event) =>
                    setClientDraft((current) => ({ ...current, name: event.target.value }))
                  }
                  required
                />
              </label>
              <Field
                n="date"
                l="Data do cadastro"
                t="date"
                v={existingClient?.date || today()}
              />
            </div>
            <div className="row">
              <label>
                <span>Telefone/WhatsApp</span>
                <input
                  name="phone"
                  value={clientDraft.phone}
                  inputMode="tel"
                  onChange={(event) =>
                    setClientDraft((current) => ({
                      ...current,
                      phone: formatClientPhone(event.target.value),
                    }))
                  }
                  required={!existingClient}
                />
              </label>
              <label>
                <span>CPF</span>
                <input
                  name="cpf"
                  value={clientDraft.cpf}
                  inputMode="numeric"
                  maxLength={14}
                  onChange={(event) => {
                    setClientDraft((current) => ({
                      ...current,
                      cpf: formatCpf(event.target.value),
                    }));
                    setClientLookupMessage("");
                  }}
                  onBlur={(event) => findClientByCpf(event.target.value)}
                  required={!existingClient}
                />
              </label>
            </div>
            <div className="addressLookup">
              <label>
                <span>CEP</span>
                <input
                  name="cep"
                  value={clientDraft.cep}
                  onChange={(event) =>
                    setClientDraft((current) => ({ ...current, cep: event.target.value }))
                  }
                  onBlur={(event) => fillAddressFromCep(event.target.value)}
                  required={!existingClient}
                />
              </label>
              <button
                type="button"
                className="iconButton"
                onClick={() => fillAddressFromCep(clientDraft.cep)}
              >
                Buscar CEP
              </button>
            </div>
            <div className="addressRow clientAddressRow">
              <label>
                <span>Endereço</span>
                <input
                  name="address0"
                  value={clientDraft.address}
                  onChange={(event) =>
                    setClientDraft((current) => ({ ...current, address: event.target.value }))
                  }
                  required={!existingClient}
                />
              </label>
              <label>
                <span>Número</span>
                <input
                  name="number"
                  value={clientDraft.number}
                  onChange={(event) =>
                    setClientDraft((current) => ({ ...current, number: event.target.value }))
                  }
                  required={!existingClient}
                />
              </label>
              <label>
                <span>Complemento</span>
                <input
                  name="complement"
                  value={clientDraft.complement}
                  onChange={(event) =>
                    setClientDraft((current) => ({
                      ...current,
                      complement: event.target.value,
                    }))
                  }
                  placeholder="Apto, bloco, sala..."
                  required={false}
                />
              </label>
              <label>
                <span>Identificação</span>
                <input
                  name="label0"
                  value={clientDraft.label}
                  onChange={(event) =>
                    setClientDraft((current) => ({ ...current, label: event.target.value }))
                  }
                  placeholder="Casa, trabalho..."
                />
              </label>
            </div>
            <div className="row three">
              <label>
                <span>Bairro</span>
                <input name="district" value={clientDraft.district} onChange={(event) => setClientDraft((current) => ({ ...current, district: event.target.value }))} />
              </label>
              <label>
                <span>Cidade</span>
                <input name="city" value={clientDraft.city} onChange={(event) => setClientDraft((current) => ({ ...current, city: event.target.value }))} />
              </label>
              <label>
                <span>Estado</span>
                <input name="state" value={clientDraft.state} onChange={(event) => setClientDraft((current) => ({ ...current, state: event.target.value }))} />
              </label>
            </div>
            <label>
              <span>Origem do lead / Grupo</span>
              <SysSelect
                name="leadSource"
                value={clientDraft.leadSource}
                onChange={(event) =>
                  setClientDraft((current) => ({
                    ...current,
                    leadSource: event.target.value,
                  }))
                }
                required={!existingClient}
              >
                <option value="" disabled>Selecione...</option>
                <option value="Grupo 1">Grupo 1</option>
                <option value="Grupo 2">Grupo 2</option>
                <option value="Grupo 3">Grupo 3</option>
                <option value="TikTok" disabled={clientDraft.leadSource !== "TikTok"}>TikTok (automático)</option>
                <option value="Shopee" disabled={clientDraft.leadSource !== "Shopee"}>Shopee (automático)</option>
              </SysSelect>
              <small className="fieldHint">
                TikTok e Shopee são preenchidos automaticamente pelas vendas de marketplace.
              </small>
            </label>
            {clientLookupMessage ? <p className="lookupMessage">{clientLookupMessage}</p> : null}
            {Array.from({ length: Math.max(0, addressCount - 1) }, (_, offset) => {
              const i = offset + 1;
              return (
              <div className="addressRow" key={i}>
                <Field
                  n={"address" + i}
                  l={"Endereço " + (i + 1)}
                  v={existingClient?.addresses[i]?.value}
                  required={false}
                />
                <Field
                  n={"complement" + i}
                  l="Complemento"
                  p="Apto, bloco, sala..."
                  v={existingClient?.addresses[i]?.complement}
                  required={false}
                />
                <Field
                  n={"label" + i}
                  l="Identificação"
                  p="Casa, trabalho..."
                  v={existingClient?.addresses[i]?.label}
                  required={false}
                />
              </div>
              );
            })}
            <button
              type="button"
              className="add"
              onClick={() => setAddressCount((n) => n + 1)}
            >
              <Plus />
              Adicionar endereço
            </button>
          </>
        ) : null}
        {type === "supplier" ? (
          <>
            <Field
              n="name"
              l="Nome do fornecedor"
              v={existingSupplier || ""}
            />
            <Choices
              name="supplierType"
              label="Tipo de fornecedor"
              a={SUPPLIER_TYPES}
              v={existingSupplierType}
            />
          </>
        ) : null}
        <footer>
          <button type="button" onClick={close}>
            Cancelar
          </button>
          <button className="primary">Salvar registro</button>
        </footer>
      </form>

      {pendingPerfumeForm ? (
        <div className="overlay nestedOverlay">
          <div className="systemDialog perfumeArrivalDialog">
            <header>
              <div>
                <small>ENTRADA NO ESTOQUE</small>
                <h2>O perfume já chegou?</h2>
              </div>
              <button
                type="button"
                onClick={() => setPendingPerfumeForm(null)}
                aria-label="Voltar ao registro da compra"
              >
                <X />
              </button>
            </header>

            <div className="perfumeArrivalContent">
              <PackageOpen />
              <div>
                <strong>{pendingArrivalName}</strong>
                {pendingArrivalMatch ? (
                  <p>
                    Este perfume já existe no estoque. Se ele já chegou, o
                    novo volume será somado ao cadastro existente, sem criar
                    outro perfume.
                  </p>
                ) : (
                  <p>
                    Se ele já chegou, será incluído no estoque. Se ainda não
                    chegou, ficará na fila de Perfumes pendentes.
                  </p>
                )}
              </div>
            </div>

            <footer className="perfumeArrivalActions">
              <button
                type="button"
                className="secondary"
                onClick={() => commitPerfumePurchase(false)}
              >
                Ainda não chegou
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => commitPerfumePurchase(true)}
              >
                <Check /> Sim, já chegou
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {newClientDialogOpen ? (
        <div className="overlay nestedOverlay">
          <div className="systemDialog saleNewClientDialog">
            <header>
              <div>
                <small>NOVA VENDA</small>
                <h2>Cadastrar novo cliente</h2>
              </div>
              <button type="button" onClick={() => setNewClientDialogOpen(false)} aria-label="Fechar cadastro de cliente">
                <X />
              </button>
            </header>

            <div className="row three clientSaleIdentityRow">
              <label><span>Nome</span><input value={clientDraft.name} onChange={(event) => setClientDraft((current) => ({ ...current, name: event.target.value }))} /></label>
              <label><span>CPF (opcional)</span><input inputMode="numeric" maxLength={14} value={clientDraft.cpf} onChange={(event) => setClientDraft((current) => ({ ...current, cpf: formatCpf(event.target.value) }))} onBlur={(event) => findClientByCpf(event.target.value)} /></label>
              <label><span>WhatsApp (opcional)</span><input inputMode="tel" value={clientDraft.phone} onChange={(event) => setClientDraft((current) => ({ ...current, phone: formatClientPhone(event.target.value) }))} /></label>
            </div>
            <div className="clientSaleAddressRow">
              <label><span>Endereço (opcional)</span><input value={clientDraft.address} onChange={(event) => setClientDraft((current) => ({ ...current, address: event.target.value }))} /></label>
              <label><span>Número (opcional)</span><input value={clientDraft.number} onChange={(event) => setClientDraft((current) => ({ ...current, number: event.target.value }))} /></label>
              <label><span>Complemento (opcional)</span><input value={clientDraft.complement} onChange={(event) => setClientDraft((current) => ({ ...current, complement: event.target.value }))} placeholder="Apto, bloco, sala..." /></label>
              <label><span>CEP (opcional)</span><input value={clientDraft.cep} onChange={(event) => setClientDraft((current) => ({ ...current, cep: event.target.value }))} onBlur={(event) => fillAddressFromCep(event.target.value)} /></label>
            </div>
            <div className="row three">
              <label><span>Bairro (opcional)</span><input value={clientDraft.district} onChange={(event) => setClientDraft((current) => ({ ...current, district: event.target.value }))} /></label>
              <label><span>Cidade (opcional)</span><input value={clientDraft.city} onChange={(event) => setClientDraft((current) => ({ ...current, city: event.target.value }))} /></label>
              <label><span>Estado (opcional)</span><SysSelect value={clientDraft.state} onChange={(event) => setClientDraft((current) => ({ ...current, state: event.target.value }))}><option value="">Selecione...</option>{BRAZIL_STATES.map((state) => <option key={state}>{state}</option>)}</SysSelect></label>
            </div>
            <div className="saleLeadSourcePicker">
              <span>Origem do lead / Grupo</span>
              <div>
                {MANUAL_LEAD_SOURCES.map((source) => (
                  <button
                    type="button"
                    key={source}
                    className={clientDraft.leadSource === source ? "active" : ""}
                    onClick={() => setClientDraft((current) => ({ ...current, leadSource: source }))}
                  >
                    {source}
                  </button>
                ))}
              </div>
            </div>
            {clientLookupMessage ? <small className="cepStatus">{clientLookupMessage}</small> : null}
            <footer className="saleNewClientActions">
              <button type="button" className="secondary" onClick={() => setNewClientDialogOpen(false)}>Cancelar</button>
              <button type="button" className="primary" onClick={saveNewSaleClient}><Check /> Salvar cliente</button>
            </footer>
          </div>
        </div>
      ) : null}

      {sellerPromptOpen ? (
        <div className="overlay nestedOverlay">
          <div className="systemDialog sellerPromptDialog">
            <header>
              <div>
                <small>NOVA VENDA</small>
                <h2>Quem realizou a venda?</h2>
                <p>Selecione o responsável para registrar a autoria desta venda.</p>
              </div>
              <button type="button" onClick={() => setSellerPromptOpen(false)} aria-label="Fechar seleção de responsável">
                <X />
              </button>
            </header>
            <div className="sellerPromptList">
              {d.teamMembers
                .filter((member) => member.active !== false)
                .map((member) => (
                  <button
                    type="button"
                    key={member.id}
                    onClick={() => chooseSeller(member.id)}
                  >
                    <span>
                      <b>{member.name}</b>
                      <small>
                        {member.role === "partner"
                          ? `Sócio · ${(member.equityPercent || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`
                          : `Funcionário · ${member.position || "Cargo não informado"}`}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SaleSupplyPicker({
  items,
  supplies,
  overrides,
  setOverrides,
}: {
  items: { ml: number; isApc?: boolean }[];
  supplies: S[];
  overrides: Record<string, number>;
  setOverrides: (value: Record<string, number>) => void;
}) {
  const { options, effectiveLines, total } = useMemo(() => {
    const nextOptions = packagingOptions({ items }, supplies);
    const effectiveSale = { items, supplyOverrides: overrides };
    const nextLines = packaging(effectiveSale, supplies).lines;
    return {
      options: nextOptions,
      effectiveLines: nextLines,
      total: nextLines.reduce((sum, line) => sum + line.total, 0),
    };
  }, [items, supplies, overrides]);

  function update(name: string, qty: number) {
    setOverrides({ ...overrides, [name]: Math.max(0, qty) });
  }

  return (
    <div className="saleSupplies">
      <div className="saleSuppliesHead">
        <div>
          <b>Insumos/suprimentos contabilizados</b>
          <small>
            Quantidades pré-calculadas pelo pedido. Você pode alterar
            manualmente.
          </small>
        </div>
        {Object.keys(overrides).length ? (
          <button type="button" onClick={() => setOverrides({})}>
            Restaurar automático
          </button>
        ) : null}
      </div>
      <div className="saleSupplyList">
        {options.map(({ name, automaticQty }) => {
          const qty = overrides[name] ?? automaticQty;
          const line = effectiveLines.find((item) => item.name === name);
          return (
            <div key={name} className={qty > 0 ? "selected" : ""}>
              <label>
                <input
                  type="checkbox"
                  checked={qty > 0}
                  onChange={(event) =>
                    update(
                      name,
                      event.target.checked ? automaticQty || 1 : 0,
                    )
                  }
                />
                <span>{name}</span>
              </label>
              <label>
                <span>Quantidade</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={qty}
                  onChange={(event) => update(name, Number(event.target.value))}
                />
              </label>
              <small>
                {line?.missing ? "Custo não cadastrado" : brl(line?.total || 0)}
              </small>
            </div>
          );
        })}
      </div>
      <strong>Total dos insumos: {brl(total)}</strong>
    </div>
  );
}

const mkP = (f: any, id = Date.now()): P => ({
  id,
  brand: String(f.brand),
  name: String(f.name),
  category: String(f.category),
  gender: String(f.gender),
  stock: Number(f.stock),
  min: 0,
  cost: Number(f.cost),
  apc: String(f.apc) === "Sim" ? 1 : 0,
});
const mkC = (f: any, n: number, id = Date.now()): C => ({
  id,
  name: String(f.name),
  phone: formatClientPhone(f.phone),
  cpf: formatCpf(f.cpf),
  cep: String(f.cep),
  number: String(f.number || ""),
  complement: String(f.complement || ""),
  district: String(f.district || ""),
  city: String(f.city || ""),
  state: String(f.state || ""),
  leadSource: LEAD_SOURCES.includes(String(f.leadSource) as LeadSource)
    ? (String(f.leadSource) as LeadSource)
    : undefined,
  date: String(f.date),
  addresses: Array.from({ length: n }, (_, i) => ({
    label: String(f["label" + i] || ""),
    value: String(f["address" + i] || ""),
    complement: String(
      i === 0 ? f.complement || "" : f["complement" + i] || "",
    ),
  })).filter((a) => a.value),
});
/**
 * Compra de perfume: seletor de marca e seletor de perfume (todos os que já
 * existiram, com ou sem estoque) ou cadastro de um perfume novo. Mostra qual
 * número de frasco a compra vai gerar.
 */
function PurchasePerfumePicker({
  products,
  brands,
  onAddBrand,
  qty,
}: {
  products: P[];
  brands: string[];
  onAddBrand?: (brand: string) => void;
  qty: number;
}) {
  const NEW_PERFUME = "__new__";
  const sortedBrands = Array.from(
    new Set(
      [...brands, ...products.map((product) => product.brand)]
        .map((brand) => String(brand || "").trim())
        .filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }));
  const [brand, setBrand] = useState("");
  const [perfumeKey, setPerfumeKey] = useState("");
  const [newName, setNewName] = useState("");
  const [creatingBrand, setCreatingBrand] = useState(false);
  const [newBrand, setNewBrand] = useState("");

  const perfumes = useMemo(() => {
    const groups = new Map<string, P[]>();
    products
      .filter(
        (product) =>
          String(product.brand || "").trim().localeCompare(brand, "pt-BR", {
            sensitivity: "base",
          }) === 0,
      )
      .forEach((product) => {
        const key = perfumeIdentity(product.brand, product.name);
        groups.set(key, [...(groups.get(key) || []), product]);
      });
    return Array.from(groups.entries())
      .map(([key, records]) => {
        const target = perfumeTargetRecord(records)!;
        return {
          key,
          records,
          target,
          name: parseBottleMarker(target.name).name,
          stock: records.reduce((sum, product) => sum + Math.max(0, Number(product.stock) || 0), 0),
          highest: highestBottleNumber(records),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }));
  }, [products, brand]);

  const selected = perfumes.find((perfume) => perfume.key === perfumeKey);
  const isNew = perfumeKey === NEW_PERFUME;
  const typedMatch = isNew
    ? perfumes.find(
        (perfume) => perfume.key === perfumeIdentity(brand, newName),
      )
    : undefined;

  function saveNewBrand() {
    const clean = newBrand.trim();
    if (!clean) return;
    const existing = sortedBrands.find(
      (item) => item.localeCompare(clean, "pt-BR", { sensitivity: "base" }) === 0,
    );
    if (!existing) onAddBrand?.(clean);
    setBrand(existing || clean);
    setPerfumeKey(existing ? "" : NEW_PERFUME);
    setCreatingBrand(false);
    setNewBrand("");
  }

  return (
    <div className="purchasePerfumePicker">
      <div className="brandFieldBlock">
        <label>
          <span>Marca</span>
          <SysSelect
            name="brand"
            value={brand}
            required
            onChange={(event) => {
              setBrand(event.target.value);
              setPerfumeKey("");
              setNewName("");
            }}
          >
            <option value="" disabled>
              Selecione a marca
            </option>
            {brand && !sortedBrands.includes(brand) ? (
              <option value={brand}>{brand}</option>
            ) : null}
            {sortedBrands.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </SysSelect>
        </label>
        {onAddBrand ? (
          !creatingBrand ? (
            <button
              type="button"
              className="inlineAddBrandButton"
              onClick={() => setCreatingBrand(true)}
            >
              <Plus /> Adicionar nova marca
            </button>
          ) : (
            <div className="inlineAddBrandEditor">
              <input
                value={newBrand}
                onChange={(event) => setNewBrand(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    saveNewBrand();
                  }
                }}
                placeholder="Nome da nova marca"
                autoFocus
              />
              <button type="button" className="iconButton" onClick={saveNewBrand}>
                <Check /> Adicionar
              </button>
              <button
                type="button"
                className="iconButton"
                onClick={() => {
                  setCreatingBrand(false);
                  setNewBrand("");
                }}
              >
                <X /> Cancelar
              </button>
            </div>
          )
        ) : null}
      </div>

      <label>
        <span>Perfume</span>
        <SysSelect
          value={perfumeKey}
          disabled={!brand}
          required
          onChange={(event) => setPerfumeKey(event.target.value)}
        >
          <option value="" disabled>
            {brand ? "Selecione o perfume" : "Escolha a marca primeiro"}
          </option>
          {perfumes.map((perfume) => (
            <option key={perfume.key} value={perfume.key}>
              {perfume.name} ·{" "}
              {perfume.stock > 0
                ? `${perfume.stock.toLocaleString("pt-BR")} ml em estoque`
                : "sem estoque"}{" "}
              · último frasco nº {perfume.highest || 1}
            </option>
          ))}
          <option value={NEW_PERFUME}>+ Novo perfume desta marca</option>
        </SysSelect>
      </label>

      {isNew ? (
        <>
          <Field
            n="productName"
            l="Nome do novo perfume"
            v={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
          <Choices name="category" label="Categoria" a={["Nicho", "Árabe", "Designer"]} />
          <Choices name="gender" label="Público" a={["Masculino", "Feminino", "Unissex"]} />
        </>
      ) : selected ? (
        <>
          <input type="hidden" name="productName" value={selected.name} />
          <input type="hidden" name="perfumeProductId" value={selected.target.id} />
          <input type="hidden" name="category" value={selected.target.category || "Designer"} />
          <input type="hidden" name="gender" value={selected.target.gender || "Unissex"} />
        </>
      ) : null}

      {selected ? (
        <div className="purchaseBottleNotice">
          <PackageOpen />
          <div>
            <strong>Recompra de {selected.name}</strong>
            <span>{bottleNumbersLabel(selected.highest, qty)}</span>
          </div>
        </div>
      ) : isNew && brand ? (
        <div className={"purchaseBottleNotice" + (typedMatch ? " warning" : "")}>
          <PackageOpen />
          <div>
            <strong>
              {typedMatch ? "Esse perfume já existe" : "Perfume novo no estoque"}
            </strong>
            <span>
              {typedMatch
                ? `Ele será tratado como recompra de ${typedMatch.name}. ${bottleNumbersLabel(typedMatch.highest, qty)}`
                : bottleNumbersLabel(0, qty)}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function BrandFields({
  brands,
  value,
  onAddBrand,
}: {
  brands: string[];
  value?: string;
  onAddBrand?: (brand: string) => void;
}) {
  const sortedBrands = Array.from(
    new Set(brands.map((brand) => brand.trim()).filter(Boolean)),
  ).sort((a, b) =>
    a.localeCompare(b, "pt-BR", { sensitivity: "base" }),
  );
  const [currentBrand, setCurrentBrand] = useState(value || "");
  const [creatingBrand, setCreatingBrand] = useState(false);
  const [newBrand, setNewBrand] = useState("");

  function saveNewBrand() {
    const clean = newBrand.trim();
    if (!clean) return;
    const duplicated = sortedBrands.some(
      (brand) =>
        brand.localeCompare(clean, "pt-BR", { sensitivity: "base" }) === 0,
    );
    if (duplicated) {
      void showAlert("Esta marca já está cadastrada.");
      setCurrentBrand(
        sortedBrands.find(
          (brand) =>
            brand.localeCompare(clean, "pt-BR", { sensitivity: "base" }) === 0,
        ) || clean,
      );
      setCreatingBrand(false);
      setNewBrand("");
      return;
    }
    onAddBrand?.(clean);
    setCurrentBrand(clean);
    setCreatingBrand(false);
    setNewBrand("");
  }

  return (
    <div className="brandFieldBlock">
      <label>
        <span>Marca</span>
        <ComboInput
          name="brand"
          options={sortedBrands}
          value={currentBrand}
          onChange={(event) => setCurrentBrand(event.target.value)}
          placeholder="Selecione ou digite uma marca"
          required
        />
      </label>
      {onAddBrand ? (
        <>
          {!creatingBrand ? (
            <button
              type="button"
              className="inlineAddBrandButton"
              onClick={() => setCreatingBrand(true)}
            >
              <Plus /> Adicionar nova marca
            </button>
          ) : (
            <div className="inlineAddBrandEditor">
              <input
                value={newBrand}
                onChange={(event) => setNewBrand(event.target.value)}
                placeholder="Nome da nova marca"
                autoFocus
              />
              <button type="button" className="iconButton" onClick={saveNewBrand}>
                <Check /> Adicionar
              </button>
              <button
                type="button"
                className="iconButton"
                onClick={() => {
                  setCreatingBrand(false);
                  setNewBrand("");
                }}
              >
                <X /> Cancelar
              </button>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
function ProductFields({
  product,
  brands,
  onAddBrand,
}: {
  product?: P;
  brands: string[];
  onAddBrand?: (brand: string) => void;
}) {
  return (
    <>
      <BrandFields
        brands={brands}
        value={product?.brand}
        onAddBrand={onAddBrand}
      />
      <Field n="name" l="Perfume" v={product?.name} />
      <Choices
        name="category"
        label="Categoria"
        a={["Nicho", "Árabe", "Designer"]}
        v={product?.category}
      />
      <Choices
        name="gender"
        label="Público"
        a={["Masculino", "Feminino", "Unissex"]}
        v={product?.gender}
      />
      <Choices
        name="apc"
        label="APC?"
        a={["Sim", "Não"]}
        v={product ? (product.apc ? "Sim" : "Não") : "Sim"}
      />
      <div className="row three">
        <Field n="stock" l="Estoque (ml)" t="number" v={product?.stock} />
        <Field n="cost" l="Custo por ml" t="number" v={product?.cost} />
        <Field
          n="bottleNumber"
          l="Numeração do frasco"
          t="number"
          v={product?.bottleNumber || 1}
        />
      </div>
      <small className="fieldHint">
        Você pode corrigir manualmente qual é o frasco atual sem alterar o nome do perfume.
      </small>
      <ProductPricesEditor product={product} />
    </>
  );
}

/**
 * Preços de venda por frasco, dentro do formulário do perfume. Os valores
 * de todos os frascos vão num campo oculto (bottlePricesJson) do formulário.
 */
function ProductPricesEditor({ product }: { product?: P }) {
  const currentBottle = Math.max(1, Number(product?.bottleNumber) || 1);
  const bottleOptions = Array.from(
    new Set([
      currentBottle,
      ...(product?.bottleHistory || []).map((entry) => Math.max(1, Number(entry.number) || 1)),
      ...Object.keys(product?.bottlePrices || {}).map(Number).filter((n) => n > 0),
    ]),
  ).sort((a, b) => b - a);
  type Draft = { decants: Record<string, string>; apc: string; apcMl: string };
  const toDraft = (price?: BottlePrice): Draft => ({
    decants: Object.fromEntries(
      PRICE_VOLUMES.map((ml) => {
        const value = price?.decants?.[String(ml)];
        return [String(ml), value ? String(value).replace(".", ",") : ""];
      }),
    ),
    apc: price?.apc ? String(price.apc).replace(".", ",") : "",
    apcMl: price?.apcMl ? String(price.apcMl) : "",
  });
  const [bottle, setBottle] = useState(currentBottle);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      Object.entries(product?.bottlePrices || {}).map(([number, price]) => [number, toDraft(price)]),
    ),
  );
  const draft = drafts[String(bottle)] || toDraft(undefined);
  const serialized = JSON.stringify(
    Object.fromEntries(
      (Object.entries(drafts) as [string, Draft][]).map(([number, value]) => [
        number,
        {
          decants: Object.fromEntries(
            PRICE_VOLUMES.map((ml) => [String(ml), parseDecimal(value.decants[String(ml)])]),
          ),
          apc: parseDecimal(value.apc),
          apcMl: Number(value.apcMl) || 0,
        },
      ]),
    ),
  );
  function update(change: Partial<Draft>) {
    setDrafts((current) => ({
      ...current,
      [String(bottle)]: { ...(current[String(bottle)] || toDraft(undefined)), ...change },
    }));
  }
  const previousBottle = bottleOptions.find(
    (number) => number < bottle && drafts[String(number)],
  );

  return (
    <section className="productPricesEditor">
      <input type="hidden" name="bottlePricesJson" value={serialized} />
      <header>
        <div>
          <strong>Preços de venda</strong>
          <span>
            Os preços do frasco atual aparecem no catálogo. Deixe em branco os volumes que não vende.
          </span>
        </div>
        <label className="productPricesBottle">
          <span>Frasco</span>
          <SysSelect value={String(bottle)} onChange={(event) => setBottle(Number(event.target.value))}>
            {bottleOptions.map((number) => (
              <option key={number} value={String(number)}>
                nº {number}
                {number === currentBottle ? " (atual)" : ""}
              </option>
            ))}
          </SysSelect>
        </label>
      </header>
      <div className="productPricesGrid">
        {PRICE_VOLUMES.map((ml) => (
          <label key={ml}>
            <span>{ml} ml</span>
            <input
              inputMode="decimal"
              placeholder="R$ 0,00"
              value={draft.decants[String(ml)] || ""}
              onChange={(event) =>
                update({ decants: { ...draft.decants, [String(ml)]: event.target.value } })
              }
            />
          </label>
        ))}
        <label className="apc">
          <span>APC</span>
          <input
            inputMode="decimal"
            placeholder="R$ 0,00"
            value={draft.apc}
            onChange={(event) => update({ apc: event.target.value })}
          />
        </label>
        <label className="apc">
          <span>ml do APC</span>
          <input
            inputMode="numeric"
            placeholder="ex.: 30"
            value={draft.apcMl}
            onChange={(event) => update({ apcMl: event.target.value.replace(/\D/g, "") })}
          />
        </label>
      </div>
      {previousBottle && !drafts[String(bottle)] ? (
        <button
          type="button"
          className="secondary productPricesCopy"
          onClick={() => update(drafts[String(previousBottle)])}
        >
          <Copy /> Copiar preços do frasco nº {previousBottle}
        </button>
      ) : null}
    </section>
  );
}
function ProductSearch({
  index,
  products,
  value,
  onChange,
  onSelectFabio,
}: {
  index: number;
  products: P[];
  value?: number;
  onChange?: () => void;
  /** Mostra a opção "Perfume do Fábio" (acervo pessoal, fora do estoque e do catálogo). */
  onSelectFabio?: () => void;
}) {
  const selected = useMemo(
    () => products.find((product) => product.id === value),
    [products, value],
  );
  const [query, setQuery] = useState(
    selected ? productDisplayName(selected) : "",
  );
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (selected) setQuery(productDisplayName(selected));
  }, [selected?.id]);

  const selectableProducts = useMemo(() => {
    const displayNames = Array.from(
      new Set(products.map((product) => productDisplayName(product))),
    );
    return displayNames
      .map((displayName) =>
        resolveSaleProduct(products, displayName, {
          preferredId:
            selected && productDisplayName(selected) === displayName
              ? selected.id
              : undefined,
        }),
      )
      .filter(Boolean) as P[];
  }, [products, selected?.id]);

  const filteredProducts = useMemo(
    () =>
      selectableProducts
        .filter((product) =>
          smartSearchMatch(
            query,
            productDisplayName(product),
            product.brand,
            product.name,
            product.category,
            product.gender,
          ),
        )
        .slice(0, 30),
    [selectableProducts, query],
  );

  function selectProduct(product: P) {
    setQuery(productDisplayName(product));
    setOpen(false);
    window.setTimeout(() => onChange?.(), 0);
  }

  return (
    <label className="saleProductSearch">
      <span>Perfume {index + 1}</span>
      <div className="saleProductSearchControl">
        <Search />
        <input
          name={"productName" + index}
          value={query}
          placeholder="Digite para buscar..."
          autoComplete="off"
          required
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        />
      </div>
      {open ? (
        <div className="saleProductSearchPopover">
          {onSelectFabio ? (
            <button
              type="button"
              className="fabioPerfumeOption"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setOpen(false);
                onSelectFabio();
              }}
            >
              <span>
                <b>Perfume do Fábio</b>
                <small>Acervo pessoal · não sai do estoque da DAF · vira conta a pagar ao Fábio</small>
              </span>
              <em className="available">Sem limite de ml</em>
            </button>
          ) : null}
          {filteredProducts.map((product) => (
            <button
              type="button"
              key={product.id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectProduct(product)}
            >
              <span>
                <b>{productDisplayName(product)}</b>
                <small>
                  {product.stock.toLocaleString("pt-BR", {
                    maximumFractionDigits: 2,
                  })}{" "}
                  ml disponíveis · Frasco nº {product.bottleNumber || 1}
                </small>
                <CrmReservedNote product={product} />
              </span>
              <em className={product.apc ? "available" : "unavailable"}>
                APC {product.apc ? "disponível" : "indisponível"}
              </em>
            </button>
          ))}
          {!filteredProducts.length ? (
            <p className="empty">Nenhum perfume encontrado.</p>
          ) : null}
          {selectableProducts.length > 30 &&
          filteredProducts.length === 30 ? (
            <small className="saleProductSearchHint">
              Refine a busca para ver mais resultados.
            </small>
          ) : null}
        </div>
      ) : null}
    </label>
  );
}
function Choices({
  label,
  a,
  v,
  set,
  name,
}: {
  label: string;
  a: string[];
  v?: string;
  set?: (x: string) => void;
  name?: string;
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      {a.map((x, i) => (
        <label key={x}>
          <input
            type="radio"
            name={name || label}
            value={x}
            checked={set ? v === x : undefined}
            defaultChecked={!set ? (v ? x === v : i === 0) : undefined}
            onChange={() => set?.(x)}
          />
          <span>{x}</span>
        </label>
      ))}
    </fieldset>
  );
}
function Field({
  n,
  l,
  t = "text",
  v,
  p,
  required = true,
  onChange,
  decimalOnly = false,
  formatter,
  inputMode,
  maxLength,
}: {
  n: string;
  l: string;
  t?: string;
  v?: string | number;
  p?: string;
  required?: boolean;
  onChange?: (e: any) => void;
  decimalOnly?: boolean;
  formatter?: (value: string) => string;
  inputMode?: "none" | "text" | "tel" | "url" | "email" | "numeric" | "decimal" | "search";
  maxLength?: number;
}) {
  if (t === "date") {
    return (
      <label>
        <span>{l}</span>
        <DateInput
          name={n}
          defaultValue={v === undefined ? undefined : String(v)}
          required={required}
          onChange={onChange}
        />
      </label>
    );
  }
  return (
    <label>
      <span>{l}</span>
      <input
        name={n}
        type={decimalOnly ? "text" : t}
        inputMode={decimalOnly ? "decimal" : inputMode}
        pattern={decimalOnly ? "[0-9]+([,.][0-9]+)?" : undefined}
        defaultValue={formatter ? formatter(String(v ?? "")) : v}
        placeholder={p}
        required={required}
        maxLength={maxLength}
        step={t === "number" ? "0.01" : undefined}
        onChange={(event) => {
          if (formatter) {
            event.currentTarget.value = formatter(event.currentTarget.value);
          }
          onChange?.(event);
        }}
      />
    </label>
  );
}
function Select({
  n,
  l,
  o,
  value,
}: {
  n: string;
  l: string;
  o: (string | number)[][];
  value?: string | number;
}) {
  return (
    <label>
      <span>{l}</span>
      <SysSelect name={n} required defaultValue={value ?? ""}>
        <option value="" disabled>
          Selecione...
        </option>
        {o.map((x, i) => (
          <option key={i} value={x[0]}>
            {x[1]}
          </option>
        ))}
      </SysSelect>
    </label>
  );
}
function History({ id, d, close }: { id: number; d: D; close: () => void }) {
  const c = d.clients.find((client) => client.id === id);
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [month, setMonth] = useState(() => {
    const latest = d.sales
      .filter((sale) => sale.clientId === id)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    return latest?.date?.slice(0, 7) || today().slice(0, 7);
  });
  const [saleDay, setSaleDay] = useState("");
  const customerSales = d.sales
    .filter((sale) => sale.clientId === id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const completedSales = customerSales.filter(
    (sale) => sale.status !== "cancelled",
  );
  const filteredSales = customerSales.filter((sale) => {
    const perfumeText = sale.items
      .map((item) => {
        const product = d.products.find(
          (candidate) => candidate.id === item.productId,
        );
        return product
          ? product.brand + " " + product.name
          : isFabioItem(item)
            ? saleItemName(item, d)
            : sale.description || "";
      })
      .join(" ");
    return (
      smartSearchMatch(query, perfumeText, sale.description) &&
      (!month || sale.date.startsWith(month)) &&
      (!saleDay || sale.date === saleDay)
    );
  });
  const totalPurchased = completedSales.reduce(
    (sum, sale) => sum + (isNoCost(sale) ? 0 : Math.max(0, sale.total)),
    0,
  );
  const bottleCount = completedSales.reduce(
  (sum, sale) =>
    sum + sale.items.filter((item) => !item.isApc).length,
  0,
);
const apcCount = completedSales.reduce(
  (sum, sale) =>
    sum + sale.items.filter((item) => Boolean(item.isApc)).length,
  0,
);
  const lastPurchase = completedSales[0];
  const lastPurchaseDays = lastPurchase
    ? Math.max(
        0,
        Math.floor(
          (new Date(today() + "T12:00:00").getTime() -
            new Date(lastPurchase.date + "T12:00:00").getTime()) /
            86400000,
        ),
      )
    : null;
  return (
    <div className="overlay">
      <div className="history clientHistory">
        <header className="clientHistoryHeader">
          <div className="clientHistoryTitle">
            <h2>{c?.name}</h2>
            <span>
              Cliente desde {c?.date ? dateBR(c.date) : "data não informada"}
            </span>
          </div>
          <button onClick={close} aria-label="Fechar histórico">
            <X />
          </button>
        </header>

        <div className="clientHistoryContact">
          <span>
            <b>CEP:</b> {c?.cep || "Não informado"}
          </span>
          {c?.addresses.map((address, index) => (
            <span key={index}>
              <b>{address.label || "Endereço"}:</b> {address.value}
            </span>
          ))}
        </div>

        <div className="clientHistoryStats">
          <div>
            <span>Valor total comprado</span>
            <b>{brl(totalPurchased)}</b>
          </div>
          <div>
            <span>Pedidos realizados</span>
            <b>{completedSales.length}</b>
          </div>
          <div>
            <span>Frascos comprados</span>
            <b>{bottleCount}</b>
          </div>
          <div>
            <span>APC's comprados</span>
            <b>{apcCount}</b>
          </div>
          <div>
            <span>Última compra em</span>
            <b>
              {lastPurchaseDays === null
                ? "Sem compras"
                : lastPurchaseDays +
                  " " +
                  (lastPurchaseDays === 1 ? "dia" : "dias")}
            </b>
          </div>
        </div>

        <div className="clientHistorySales">
          <div className="clientHistorySalesHead">
            <div>
              <h3>Histórico de compras</h3>
              <p>
                {month || saleDay
                  ? "Exibindo o período selecionado."
                  : "Histórico completo do cliente (lifetime)."}
              </p>
            </div>
          </div>

          <div className="clientHistoryToolbar">
            <label className="clientHistorySearch">
              <Search />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Pesquisar por perfume pedido"
                aria-label="Pesquisar perfume no histórico do cliente"
              />
            </label>
            <div className="historyMonthPicker" aria-label="Mês do histórico do cliente">
              <button
                type="button"
                onClick={() => setMonth((current) => shiftMonthKey(current || today().slice(0, 7), -1))}
                aria-label="Mês anterior"
              >
                <ChevronLeft />
              </button>
              <b>{month ? periodMonthLabel(month) : "Todo o histórico"}</b>
              <button
                type="button"
                onClick={() => setMonth((current) => shiftMonthKey(current || today().slice(0, 7), 1))}
                aria-label="Próximo mês"
              >
                <ChevronRight />
              </button>
              <button
                type="button"
                className="historyAllButton"
                onClick={() => {
                  setMonth("");
                  setSaleDay("");
                }}
              >
                Todos
              </button>
            </div>
            <button
              type="button"
              className={showFilters || saleDay ? "historyFilterButton active" : "historyFilterButton"}
              onClick={() => setShowFilters((visible) => !visible)}
            >
              <CalendarDays />
              Data específica
            </button>
          </div>

          {showFilters ? (
            <div className="clientHistoryFilters compact">
              <label>
                <span>Data específica</span>
                <DateInput
                  value={saleDay}
                  onChange={(event) => {
                    setSaleDay(event.target.value);
                    if (event.target.value) setMonth("");
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setSaleDay("");
                  if (!month) setMonth(today().slice(0, 7));
                }}
              >
                Limpar data
              </button>
            </div>
          ) : null}

          <div className="clientHistoryTable">
            <table>
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Data</th>
                  <th>Perfumes</th>
                  <th>Pagamento</th>
                  <th>Total</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredSales.map((sale) => (
                  <tr
                    key={sale.id}
                    className={
                      sale.status === "cancelled" ? "cancelled" : ""
                    }
                  >
                    <td>#{orderNo(sale.id)}</td>
                    <td>{dateBR(sale.date)}</td>
                    <td>
                      {sale.items.length ? (
                        sale.items.map((item, index) => {
                          const product = d.products.find(
                            (candidate) =>
                              candidate.id === item.productId,
                          );
                          return (
                            <small key={index}>
                              {product
                                ? product.brand + " " + product.name
                                : saleItemName(item, d)}{" "}
                              — {item.ml} ml
                              {item.isApc ? " · APC" : ""}
                            </small>
                          );
                        })
                      ) : (
                        <small>
                          {sale.description || "Venda antiga"}
                        </small>
                      )}
                    </td>
                    <td>{sale.payment}</td>
                    <td>{brl(isNoCost(sale) ? 0 : sale.total)}</td>
                    <td>{saleBadge(sale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filteredSales.length ? (
              <p className="empty">
                Nenhuma compra encontrada com estes filtros.
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}


// ─── Pedidos do CRM (aprovação no Dashboard) ─────────────────────────────────

const EMPTY_RESERVED: Record<string, number> = {};
/** ml reservados por pedidos pendentes do CRM, por externalId do produto. */
const CrmReservedContext = createContext<Record<string, number>>(EMPTY_RESERVED);
const formatPlainMl = (value: number) =>
  value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

function useCrmReservedMl(product?: P) {
  const reserved = useContext(CrmReservedContext);
  if (!product?.externalId) return 0;
  return Math.max(0, Number(reserved[product.externalId]) || 0);
}

/** Aviso exibido onde os ml disponíveis aparecem. */
function CrmReservedNote({ product }: { product: P }) {
  const ml = useCrmReservedMl(product);
  if (ml <= 0) return null;
  return (
    <small className="crmReservedNote">
      {formatPlainMl(ml)} ml reservado{ml === 1 ? "" : "s"} para pedidos do CRM ·{" "}
      {formatPlainMl(Math.max(0, product.stock - ml))} ml livres
    </small>
  );
}

const CRM_SHIPPING_METHODS: NonNullable<V["shippingMethod"]>[] = [
  "Correios",
  "Correios Sedex",
  "Correios PAC",
  "Correios Mini",
  "Loggi",
  "Jadlog",
  "Uber/Pessoalmente",
  "À definir",
];
const CRM_PAYMENTS = ["Pix", "Cartão de Crédito", "Dinheiro", "À prazo", "Outro"];

function crmShippingMethod(text?: string): V["shippingMethod"] | "" {
  const value = String(text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  if (!value) return "";
  const exact = CRM_SHIPPING_METHODS.find((method) => method.toLowerCase() === value);
  if (exact) return exact;
  if (value.includes("sedex")) return "Correios Sedex";
  if (/\bpac\b/.test(value)) return "Correios PAC";
  if (value.includes("mini")) return "Correios Mini";
  if (value.includes("loggi")) return "Loggi";
  if (value.includes("jadlog")) return "Jadlog";
  if (value.includes("uber") || value.includes("pessoal") || value.includes("retir") || value.includes("maos"))
    return "Uber/Pessoalmente";
  if (value.includes("correio")) return "Correios";
  if (value.includes("definir") || value.includes("combinar")) return "À definir";
  return "";
}

function crmPayment(text?: string | null) {
  const value = String(text || "").trim();
  if (!value) return { payment: "", note: "" };
  const known = CRM_PAYMENTS.find((item) => item.toLowerCase() === value.toLowerCase());
  if (known) return { payment: known, note: "" };
  const lower = value.toLowerCase();
  if (lower.includes("pix")) return { payment: "Pix", note: "" };
  if (lower.includes("cart")) return { payment: "Cartão de Crédito", note: "" };
  if (lower.includes("dinheiro")) return { payment: "Dinheiro", note: "" };
  if (lower.includes("prazo")) return { payment: "À prazo", note: "" };
  return { payment: "Outro", note: value };
}

/** Preço cadastrado no Dashboard para o item, no frasco atual do perfume. */
function dashboardPriceFor(product: P | undefined, item: { ml: number; isApc?: boolean }) {
  if (!product) return undefined;
  const prices = product.bottlePrices?.[String(product.bottleNumber || 1)];
  if (!prices) return undefined;
  const value = item.isApc ? prices.apc : prices.decants?.[String(item.ml)];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

type CrmApprovalEdits = {
  sellerId: number;
  payment: string;
  paymentNote?: string;
  paid: number;
  dueDate?: string;
  total: number;
  shippingMethod: NonNullable<V["shippingMethod"]>;
  shippingPaidBy: "client" | "daf";
  shippingCost: number;
  client?: {
    name: string;
    phone: string;
    cpf: string;
    cep: string;
    address: string;
    number: string;
    complement: string;
    district: string;
    city: string;
    state: string;
    leadSource: string;
  };
};

/**
 * Monta o estado com a venda aprovada, pelo mesmo caminho de uma venda direta
 * lançada no formulário: cliente (criado na aprovação quando é novo), baixa de
 * estoque e de APC, insumos, vendedor e herança do preparo pendente do cliente.
 */
function buildSaleFromCrmOrder(x: D, order: CrmOrderRequest, edits: CrmApprovalEdits) {
  const date = today();
  const items: L[] = order.items.map((item) => {
    const product = x.products.find((p) => p.externalId === item.productExternalId);
    if (!product) throw Error("UNKNOWN_PRODUCT");
    return {
      productId: product.id,
      ml: Number(item.ml) || 0,
      isApc: Boolean(item.isApc),
      unitCost: product.cost ?? 0,
      bottleNumber: product.bottleNumber ?? 1,
      unitPrice: Math.max(0, Number(item.unitPrice) || 0),
    };
  });

  let clients = x.clients;
  let clientId = 0;
  if (order.client?.externalId) {
    const existing = x.clients.find((client) => client.externalId === order.client.externalId);
    if (!existing) throw Error("UNKNOWN_CLIENT");
    clientId = existing.id;
  } else {
    const data = edits.client;
    if (!data || !data.name.trim()) throw Error("INVALID_REQUEST");
    clientId = Math.max(Date.now(), ...x.clients.map((client) => client.id + 1));
    const leadSource = MANUAL_LEAD_SOURCES.includes(data.leadSource as LeadSource)
      ? (data.leadSource as LeadSource)
      : undefined;
    clients = [
      ...clients,
      {
        id: clientId,
        name: data.name.trim(),
        phone: formatClientPhone(data.phone),
        cpf: formatCpf(data.cpf),
        cep: data.cep.trim(),
        number: data.number.trim(),
        complement: data.complement.trim(),
        district: data.district.trim(),
        city: data.city.trim(),
        state: data.state.trim().toUpperCase(),
        leadSource,
        date,
        addresses: data.address.trim()
          ? [
              {
                label: "Principal",
                value: data.address.trim(),
                complement: data.complement.trim(),
                district: data.district.trim(),
                city: data.city.trim(),
                state: data.state.trim().toUpperCase(),
              },
            ]
          : [],
      },
    ];
  }

  const pendingPreparationSale = x.sales.find(
    (sale) =>
      sale.status !== "cancelled" &&
      !sale.prepared &&
      !isHistoricalSale(sale) &&
      !isMarketplaceSale(sale) &&
      sale.clientId === clientId,
  );
  const inheritedPreparationStatus = pendingPreparationSale
    ? getPreparationStatus(pendingPreparationSale)
    : undefined;
  const saleExternalId = crypto.randomUUID();
  const remaining = Math.max(0, edits.total - edits.paid);
  const installments =
    edits.payment === "À prazo" && edits.dueDate && remaining > 0
      ? [{ date: edits.dueDate, amount: remaining }]
      : [];
  const discountPercent = Math.max(0, Math.min(100, Number(order.discount?.percent) || 0));
  const sale: V = {
    id: x.sales.reduce((max, current) => Math.max(max, current.id), 0) + 1,
    externalId: saleExternalId,
    date,
    clientId,
    items,
    total: edits.total,
    paid: edits.paid,
    payment: edits.payment,
    paymentNote: edits.payment === "Outro" ? edits.paymentNote || "" : undefined,
    dueDate: installments[0]?.date,
    installment: installments[0]?.amount,
    installments,
    prepared: false,
    sent: false,
    preparationStatus: inheritedPreparationStatus,
    accumulatingDecants: inheritedPreparationStatus === "accumulating",
    status: "active",
    sellerId: edits.sellerId,
    expenses: 0,
    channel: "direct",
    marketplaceFee: 0,
    shippingCost: edits.shippingPaidBy === "daf" ? edits.shippingCost : 0,
    shippingPaidBy: edits.shippingPaidBy,
    shippingMethod: edits.shippingMethod,
    discount: discountPercent
      ? { percent: discountPercent, reason: order.discount?.reason || undefined }
      : undefined,
    crmRequestId: order.crmRequestId,
  };
  const products = x.products.map((p) => {
    const soldMl = items
      .filter((item) => item.productId === p.id)
      .reduce((sum, item) => sum + item.ml, 0);
    const soldApc = items.some((item) => item.productId === p.id && item.isApc) ? 1 : 0;
    if (!soldMl && !soldApc) return p;
    return {
      ...p,
      stock: Math.max(0, p.stock - soldMl),
      apc: Math.max(0, Math.min(1, p.apc - soldApc)),
    };
  });
  const next: D = {
    ...x,
    clients,
    sales: [sale, ...x.sales],
    products,
    supplies: moveSupplyStock(x.supplies, sale, -1),
  };
  return { next, saleExternalId, saleId: sale.id };
}

const CRM_STATUS_LABEL: Record<string, string> = {
  pending: "Pendente",
  approved: "Aprovado",
  rejected: "Recusado",
  cancelled: "Cancelado pelo CRM",
  expired: "Vencido",
};

function crmEffectiveStatus(order: CrmOrderRequest, now = Date.now()) {
  return order.status === "pending" && new Date(order.expiresAt).getTime() <= now
    ? "expired"
    : order.status;
}

function crmOrderClientName(order: CrmOrderRequest, d: D) {
  if (order.client?.externalId) {
    return (
      d.clients.find((client) => client.externalId === order.client.externalId)?.name ||
      "Cliente não encontrado"
    );
  }
  return order.client?.name || "Cliente novo";
}

function crmItemLabel(item: CrmOrderRequest["items"][number], d: D) {
  const product = d.products.find((p) => p.externalId === item.productExternalId);
  const name = product ? `${product.brand} ${product.name}` : "Perfume não encontrado";
  return item.isApc ? `${name} · APC ${formatPlainMl(item.ml)} ml` : `${name} · ${formatPlainMl(item.ml)} ml`;
}

const dateTimeBR = (value?: string | null) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
};

function CrmOrdersPage({
  d,
  orders,
  refresh,
  approve,
  reject,
  notify,
}: {
  d: D;
  orders: CrmOrdersSnapshot | null | undefined;
  refresh: () => Promise<void>;
  approve: (order: CrmOrderRequest, edits: CrmApprovalEdits) => Promise<void>;
  reject: (order: CrmOrderRequest, reason: string) => Promise<void>;
  notify: (message: string) => void;
}) {
  const [tab, setTab] = useState<"pending" | "decided">("pending");
  const [openId, setOpenId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const now = Date.now();
  const all = orders?.requests || [];
  const pending = all.filter((order) => crmEffectiveStatus(order, now) === "pending");
  const decided = all.filter((order) => crmEffectiveStatus(order, now) !== "pending");
  const list = tab === "pending" ? pending : decided;
  const open = openId ? all.find((order) => order.id === openId) : undefined;

  if (orders === undefined) {
    return <p className="empty">Carregando pedidos do CRM…</p>;
  }
  if (orders === null) {
    return (
      <section className="card crmOrdersMissing">
        <h2>Pedidos do CRM</h2>
        <p>
          A função de pedidos ainda não está instalada no banco. Depois que a migração for
          aplicada, os pedidos enviados pelo CRM aparecem aqui para aprovar ou recusar.
        </p>
      </section>
    );
  }
  return (
    <div className="crmOrdersPage">
      <div className="crmOrdersHead">
        <p>
          Pedidos enviados pelo CRM. O estoque fica reservado até você aprovar ou recusar, ou até a
          reserva vencer (72 horas).
        </p>
        <button
          className="secondary"
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true);
            await refresh();
            setRefreshing(false);
          }}
        >
          {refreshing ? "Atualizando…" : "Atualizar"}
        </button>
      </div>
      <div className="segmented">
        <button className={tab === "pending" ? "active" : ""} onClick={() => setTab("pending")}>
          Para aprovar{pending.length ? ` (${pending.length})` : ""}
        </button>
        <button className={tab === "decided" ? "active" : ""} onClick={() => setTab("decided")}>
          Decididos
        </button>
      </div>
      {!list.length ? (
        <p className="empty">
          {tab === "pending" ? "Nenhum pedido do CRM aguardando aprovação." : "Nenhum pedido decidido nos últimos 60 dias."}
        </p>
      ) : (
        <div className="crmOrdersList">
          {list.map((order) => {
            const status = crmEffectiveStatus(order, now);
            const isNewClient = !order.client?.externalId;
            return (
              <button
                type="button"
                key={order.id}
                className={"crmOrderCard status-" + status}
                onClick={() => setOpenId(order.id)}
              >
                <div className="crmOrderCardTop">
                  <span>
                    <b>{crmOrderClientName(order, d)}</b>
                    {isNewClient ? <em className="crmBadge new">Cliente novo</em> : null}
                  </span>
                  <strong>{brl(Number(order.total) || 0)}</strong>
                </div>
                <ul>
                  {order.items.map((item, index) => (
                    <li key={index}>{crmItemLabel(item, d)}</li>
                  ))}
                </ul>
                <div className="crmOrderCardMeta">
                  <span>Enviado em {dateTimeBR(order.createdAt)}</span>
                  <span>Envio: {order.shipping?.method || "não informado"}</span>
                  {Number(order.discount?.percent) > 0 ? (
                    <span>Desconto: {formatPlainMl(Number(order.discount.percent))}%</span>
                  ) : null}
                  {status === "pending" ? (
                    <span className="crmTimeLeft">Vence em {timeLeft(order.expiresAt, now)}</span>
                  ) : (
                    <span className={"crmBadge " + status}>
                      {CRM_STATUS_LABEL[status] || status}
                      {order.decidedAt ? ` · ${dateTimeBR(order.decidedAt)}` : ""}
                    </span>
                  )}
                </div>
                {status === "rejected" && order.rejectReason ? (
                  <small className="crmRejectReason">Motivo: {order.rejectReason}</small>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
      {open ? (
        <CrmOrderDialog
          key={open.id}
          d={d}
          order={open}
          close={() => setOpenId(null)}
          approve={async (edits) => {
            await approve(open, edits);
            notify("Pedido aprovado. A venda foi lançada em Pedidos para preparar.");
            setOpenId(null);
          }}
          reject={async (reason) => {
            await reject(open, reason);
            notify("Pedido recusado. A reserva voltou para o estoque.");
            setOpenId(null);
          }}
        />
      ) : null}
    </div>
  );
}

function CrmOrderDialog({
  d,
  order,
  close,
  approve,
  reject,
}: {
  d: D;
  order: CrmOrderRequest;
  close: () => void;
  approve: (edits: CrmApprovalEdits) => Promise<void>;
  reject: (reason: string) => Promise<void>;
}) {
  const status = crmEffectiveStatus(order);
  const pending = status === "pending";
  const isNewClient = !order.client?.externalId;
  const existingClient = isNewClient
    ? undefined
    : d.clients.find((client) => client.externalId === order.client.externalId);
  const sellers = (d.teamMembers || []).filter((member) => member.active !== false);
  const initialPayment = crmPayment(order.payment);
  const initialShipping = crmShippingMethod(order.shipping?.method);
  const [sellerId, setSellerId] = useState(sellers.length === 1 ? String(sellers[0].id) : "");
  const [payment, setPayment] = useState(initialPayment.payment);
  const [paymentNote, setPaymentNote] = useState(initialPayment.note);
  const [paid, setPaid] = useState("0");
  const [dueDate, setDueDate] = useState("");
  const [total, setTotal] = useState(String(Number(order.total) || 0));
  const [shippingMethod, setShippingMethod] = useState<string>(initialShipping || "");
  const [shippingPaidBy, setShippingPaidBy] = useState<"client" | "daf">(
    order.shipping?.paidBy === "daf" ? "daf" : "client",
  );
  const [shippingCost, setShippingCost] = useState(String(Number(order.shipping?.cost) || 0));
  const [client, setClient] = useState({
    name: order.client?.name || "",
    phone: order.client?.phone || "",
    cpf: order.client?.cpf || "",
    cep: order.client?.cep || "",
    address: order.client?.address || order.shipping?.address || "",
    number: order.client?.number || "",
    complement: order.client?.complement || "",
    district: order.client?.district || "",
    city: order.client?.city || "",
    state: order.client?.state || "",
    leadSource: MANUAL_LEAD_SOURCES.includes(order.client?.leadSource as LeadSource)
      ? String(order.client?.leadSource)
      : "",
  });
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Itens com o estoque e o preço de hoje no Dashboard.
  const requestedByProduct = new Map<string, number>();
  order.items.forEach((item) =>
    requestedByProduct.set(
      item.productExternalId,
      (requestedByProduct.get(item.productExternalId) || 0) + (Number(item.ml) || 0),
    ),
  );
  const rows = order.items.map((item) => {
    const product = d.products.find((p) => p.externalId === item.productExternalId);
    const dashboardPrice = dashboardPriceFor(product, item);
    const requested = requestedByProduct.get(item.productExternalId) || 0;
    const stockShort = !product || product.stock + 0.0001 < requested;
    const apcShort = Boolean(item.isApc) && (!product || product.apc < 1);
    const priceDiffers =
      dashboardPrice !== undefined && Math.abs(dashboardPrice - (Number(item.unitPrice) || 0)) > 0.009;
    return { item, product, dashboardPrice, stockShort, apcShort, priceDiffers };
  });
  const missingProduct = rows.some((row) => !row.product);
  const stockChanged = rows.some((row) => row.stockShort || row.apcShort);
  const priceChanged = rows.some((row) => row.priceDiffers);
  const subtotal = order.items.reduce((sum, item) => sum + (Number(item.unitPrice) || 0), 0);
  const discountPercent = Number(order.discount?.percent) || 0;

  async function submitApproval(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (busy || !pending) return;
    setError("");
    const totalValue = parseDecimal(total);
    const paidValue = parseDecimal(paid);
    if (!sellerId) return setError("Selecione o vendedor.");
    if (!payment) return setError("Selecione a forma de pagamento.");
    if (payment === "Outro" && !paymentNote.trim()) return setError("Descreva a forma de pagamento.");
    if (!shippingMethod) return setError("Selecione a forma de entrega.");
    if (isNewClient && !client.name.trim()) return setError("Informe o nome do cliente.");
    if (!(totalValue >= 0) || paidValue < 0 || paidValue > totalValue + 0.009)
      return setError("Confira o total e o valor pago.");
    if (payment === "À prazo" && paidValue < totalValue && !dueDate)
      return setError("Informe o vencimento do valor a prazo.");
    if (missingProduct) return setError("Há um perfume do pedido que não existe mais no estoque. Recuse o pedido.");
    if (
      stockChanged &&
      !(await askConfirm(
        "O estoque de algum item mudou desde o envio e não cobre mais o pedido. Aprovar mesmo assim? O estoque ficará zerado nesses itens.",
      ))
    )
      return;
    setBusy(true);
    try {
      await approve({
        sellerId: Number(sellerId),
        payment,
        paymentNote: payment === "Outro" ? paymentNote.trim() : undefined,
        paid: paidValue,
        dueDate: payment === "À prazo" ? dueDate : undefined,
        total: totalValue,
        shippingMethod: shippingMethod as NonNullable<V["shippingMethod"]>,
        shippingPaidBy,
        shippingCost: shippingPaidBy === "daf" ? parseDecimal(shippingCost) : 0,
        client: isNewClient ? client : undefined,
      });
    } catch (failure) {
      setError(orderErrorMessage(failure));
      setBusy(false);
    }
  }

  async function submitRejection() {
    if (busy) return;
    const text = reason.trim();
    if (!text) return setError("Escreva um motivo curto para a recusa.");
    setBusy(true);
    setError("");
    try {
      await reject(text);
    } catch (failure) {
      setError(orderErrorMessage(failure));
      setBusy(false);
    }
  }

  const field = (key: keyof typeof client, label: string, props: InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label>
      <span>{label}</span>
      <input
        value={client[key]}
        onChange={(event) => setClient((current) => ({ ...current, [key]: event.target.value }))}
        disabled={!pending || busy}
        {...props}
      />
    </label>
  );

  return (
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) close();
      }}
    >
      <form className="crmOrderDialog" onSubmit={submitApproval} aria-busy={busy}>
        <header>
          <div>
            <small>PEDIDO DO CRM · {order.crmRequestId}</small>
            <h2>{crmOrderClientName(order, d)}</h2>
            <p>
              Enviado em {dateTimeBR(order.createdAt)} ·{" "}
              {pending ? `Reserva vence em ${timeLeft(order.expiresAt)}` : CRM_STATUS_LABEL[status]}
            </p>
          </div>
          <button type="button" onClick={close} aria-label="Fechar" disabled={busy}>
            <X />
          </button>
        </header>

        {pending && (isNewClient || stockChanged || priceChanged || missingProduct) ? (
          <div className="crmOrderWarnings">
            {isNewClient ? (
              <p className="crmWarn new">
                <b>Cliente novo.</b> Ele será cadastrado quando você aprovar. Confira os dados e
                complete o CPF se precisar.
              </p>
            ) : null}
            {missingProduct ? (
              <p className="crmWarn danger">
                <b>Perfume não encontrado.</b> Um item do pedido não existe mais no estoque.
              </p>
            ) : null}
            {stockChanged ? (
              <p className="crmWarn danger">
                <b>O estoque mudou desde o envio.</b> Os itens marcados não têm mais o volume (ou o
                APC) pedido.
              </p>
            ) : null}
            {priceChanged ? (
              <p className="crmWarn">
                <b>Preço diferente do Dashboard.</b> Os itens marcados foram enviados com um preço
                diferente do cadastrado para o frasco atual.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="crmOrderItems">
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Preço do CRM</th>
                <th>Preço no Dashboard</th>
                <th>Estoque hoje</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ item, product, dashboardPrice, stockShort, apcShort, priceDiffers }, index) => (
                <tr key={index}>
                  <td>{crmItemLabel(item, d)}</td>
                  <td className={priceDiffers ? "crmCellWarn" : ""}>{brl(Number(item.unitPrice) || 0)}</td>
                  <td>{dashboardPrice === undefined ? "Sem preço cadastrado" : brl(dashboardPrice)}</td>
                  <td className={stockShort || apcShort ? "crmCellDanger" : ""}>
                    {product
                      ? item.isApc
                        ? product.apc > 0
                          ? "APC disponível"
                          : "APC indisponível"
                        : `${formatPlainMl(Math.max(0, product.stock))} ml`
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="crmOrderTotals">
            <div>
              <dt>Soma dos itens</dt>
              <dd>{brl(subtotal)}</dd>
            </div>
            {discountPercent > 0 ? (
              <div>
                <dt>Desconto</dt>
                <dd>
                  {formatPlainMl(discountPercent)}%{order.discount?.reason ? ` · ${order.discount.reason}` : ""}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Frete</dt>
              <dd>
                {order.shipping?.method || "Não informado"}
                {Number(order.shipping?.cost) > 0
                  ? ` · ${brl(Number(order.shipping.cost))} (${order.shipping.paidBy === "daf" ? "DAF paga" : "cliente paga"})`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>Total enviado pelo CRM</dt>
              <dd>
                <b>{brl(Number(order.total) || 0)}</b>
              </dd>
            </div>
            {order.payment ? (
              <div>
                <dt>Pagamento combinado</dt>
                <dd>{order.payment}</dd>
              </div>
            ) : null}
          </dl>
          {order.notes ? <p className="crmOrderNotes">Observações: {order.notes}</p> : null}
          {!pending && order.rejectReason ? (
            <p className="crmOrderNotes">Motivo da recusa: {order.rejectReason}</p>
          ) : null}
        </div>

        <section className="crmOrderSection">
          <h3>Cliente</h3>
          {isNewClient ? (
            <>
              {field("name", "Nome", { required: true, maxLength: 200 })}
              <div className="row">
                {field("phone", "Telefone")}
                {field("cpf", "CPF", { inputMode: "numeric", autoComplete: "off" })}
              </div>
              <div className="row">
                {field("cep", "CEP")}
                {field("number", "Número")}
              </div>
              {field("address", "Endereço")}
              <div className="row">
                {field("complement", "Complemento")}
                {field("district", "Bairro")}
              </div>
              <div className="row">
                {field("city", "Cidade")}
                {field("state", "UF", { maxLength: 2 })}
              </div>
              <label>
                <span>Origem do lead</span>
                <SysSelect
                  value={client.leadSource}
                  disabled={!pending || busy}
                  onChange={(event) => setClient((current) => ({ ...current, leadSource: event.target.value }))}
                >
                  <option value="">Não informada</option>
                  {MANUAL_LEAD_SOURCES.map((source) => (
                    <option key={source} value={source}>
                      {source}
                    </option>
                  ))}
                </SysSelect>
              </label>
            </>
          ) : (
            <p>
              {existingClient
                ? `${existingClient.name}${existingClient.phone ? ` · ${existingClient.phone}` : ""}`
                : "Cliente não encontrado no cadastro."}
            </p>
          )}
        </section>

        {pending ? (
          <section className="crmOrderSection">
            <h3>Venda</h3>
            <div className="row">
              <label>
                <span>Vendedor</span>
                <SysSelect value={sellerId} disabled={busy} onChange={(event) => setSellerId(event.target.value)} required>
                  <option value="">Selecione...</option>
                  {sellers.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </SysSelect>
              </label>
              <label>
                <span>Forma de pagamento</span>
                <SysSelect value={payment} disabled={busy} onChange={(event) => setPayment(event.target.value)} required>
                  <option value="">Selecione...</option>
                  {CRM_PAYMENTS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </SysSelect>
              </label>
            </div>
            {payment === "Outro" ? (
              <label>
                <span>Descrição do pagamento</span>
                <input value={paymentNote} disabled={busy} maxLength={60} onChange={(event) => setPaymentNote(event.target.value)} />
              </label>
            ) : null}
            <div className="row">
              <label>
                <span>Total da venda (R$)</span>
                <input inputMode="decimal" value={total} disabled={busy} onChange={(event) => setTotal(event.target.value)} />
              </label>
              <label>
                <span>Valor já recebido (R$)</span>
                <input inputMode="decimal" value={paid} disabled={busy} onChange={(event) => setPaid(event.target.value)} />
              </label>
            </div>
            {payment === "À prazo" ? (
              <label>
                <span>Vencimento do valor a receber</span>
                <input type="date" value={dueDate} disabled={busy} onChange={(event) => setDueDate(event.target.value)} />
              </label>
            ) : null}
            <small className="crmOrderHint">
              A venda entra como “a receber” até o pagamento ser confirmado aqui no Dashboard.
            </small>
            <h3>Entrega</h3>
            <div className="row">
              <label>
                <span>Forma de entrega</span>
                <SysSelect
                  value={shippingMethod}
                  disabled={busy}
                  onChange={(event) => setShippingMethod(event.target.value)}
                  required
                >
                  <option value="">Selecione...</option>
                  {CRM_SHIPPING_METHODS.map((method) => (
                    <option key={method} value={method}>
                      {method}
                    </option>
                  ))}
                </SysSelect>
              </label>
              <label>
                <span>Frete pago pelo</span>
                <SysSelect
                  value={shippingPaidBy}
                  disabled={busy}
                  onChange={(event) => setShippingPaidBy(event.target.value === "daf" ? "daf" : "client")}
                >
                  <option value="client">Cliente</option>
                  <option value="daf">DAF</option>
                </SysSelect>
              </label>
            </div>
            {shippingPaidBy === "daf" ? (
              <label>
                <span>Custo do frete para a DAF (R$)</span>
                <input inputMode="decimal" value={shippingCost} disabled={busy} onChange={(event) => setShippingCost(event.target.value)} />
              </label>
            ) : null}
            {order.shipping?.method && !initialShipping ? (
              <small className="crmOrderHint">O CRM informou: “{order.shipping.method}”.</small>
            ) : null}
          </section>
        ) : null}

        {error ? (
          <p className="crmOrderError" role="alert">
            {error}
          </p>
        ) : null}

        {pending && rejecting ? (
          <div className="crmRejectBox">
            <label>
              <span>Motivo da recusa (curto, até 200 caracteres)</span>
              <input
                autoFocus
                value={reason}
                maxLength={200}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <div>
              <button type="button" disabled={busy} onClick={() => setRejecting(false)}>
                Voltar
              </button>
              <button type="button" className="danger" disabled={busy} onClick={submitRejection}>
                {busy ? "Recusando…" : "Confirmar recusa"}
              </button>
            </div>
          </div>
        ) : null}

        <footer>
          <button type="button" onClick={close} disabled={busy}>
            Fechar
          </button>
          {pending && !rejecting ? (
            <>
              <button type="button" className="crmRejectButton" disabled={busy} onClick={() => setRejecting(true)}>
                Recusar
              </button>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? "Aprovando…" : "Aprovar e lançar venda"}
              </button>
            </>
          ) : null}
        </footer>
      </form>
    </div>
  );
}
