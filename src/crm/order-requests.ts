import type { StateClient } from "./state-persistence";

/** Pedido enviado pelo CRM e guardado em daf_crm_order_requests (visão do administrador). */
export type CrmOrderStatus = "pending" | "approved" | "rejected" | "cancelled" | "expired";
export type CrmOrderItem = {
  productExternalId: string;
  ml: number;
  isApc?: boolean;
  unitPrice: number;
};
export type CrmOrderClient = {
  externalId?: string;
  name?: string;
  phone?: string;
  cpf?: string;
  cep?: string;
  address?: string;
  number?: string;
  complement?: string;
  district?: string;
  city?: string;
  state?: string;
  leadSource?: string;
};
export type CrmOrderRequest = {
  id: string;
  crmRequestId: string;
  status: CrmOrderStatus;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string | null;
  rejectReason?: string | null;
  saleExternalId?: string | null;
  client: CrmOrderClient;
  items: CrmOrderItem[];
  shipping: { method?: string; cost?: number; paidBy?: "client" | "daf"; address?: string };
  discount: { percent?: number; reason?: string };
  total: number;
  payment?: string | null;
  notes?: string | null;
};
export type CrmOrdersSnapshot = {
  requests: CrmOrderRequest[];
  /** ml reservados por pedidos pendentes, por externalId do produto. */
  reserved: Record<string, number>;
};

type RpcError = { code?: string; message?: string; details?: string } | null | undefined;

/** A migração dos pedidos ainda não foi aplicada neste banco. */
export function isMissingFunction(error: RpcError) {
  return (
    error?.code === "PGRST202" ||
    error?.code === "42883" ||
    String(error?.message || "").includes("Could not find the function")
  );
}

export class CrmOrderError extends Error {
  constructor(public code: string, public details?: string) {
    super(code);
  }
}

function toError(error: RpcError) {
  const message = String(error?.message || "");
  const code = message.match(/^[A-Z_]+/)?.[0] || error?.code || "UNKNOWN";
  return new CrmOrderError(code, error?.details);
}

/** Lista os pedidos. Devolve null quando a função ainda não existe no banco. */
export async function listOrderRequests(client: StateClient): Promise<CrmOrdersSnapshot | null> {
  const { data, error } = await client.rpc("daf_crm_list_order_requests");
  if (error) {
    if (isMissingFunction(error)) return null;
    throw toError(error);
  }
  return {
    requests: Array.isArray(data?.requests) ? data.requests : [],
    reserved: data?.reserved && typeof data.reserved === "object" ? data.reserved : {},
  };
}

export async function rejectOrderRequest(client: StateClient, id: string, reason: string) {
  const { data, error } = await client.rpc("daf_crm_reject_order", { p_id: id, p_reason: reason });
  if (error) throw toError(error);
  return data as CrmOrderRequest;
}

export async function issueOrderToken(client: StateClient) {
  const { data, error } = await client.rpc("daf_crm_issue_order_token");
  if (error) throw error;
  if (typeof data !== "string" || !/^[a-f0-9]{64}$/.test(data)) throw Error("Resposta inválida");
  return data;
}

export async function revokeOrderToken(client: StateClient) {
  const { error } = await client.rpc("daf_crm_revoke_order_token");
  if (error) throw error;
}

/** Mensagem curta, sem dados pessoais, para cada código de erro. */
export function orderErrorMessage(error: unknown) {
  const code = error instanceof CrmOrderError ? error.code : error instanceof Error ? error.message : "";
  switch (code) {
    case "ORDER_NOT_PENDING":
      return "Este pedido não está mais pendente (foi cancelado, venceu ou já foi decidido). A lista foi atualizada.";
    case "ORDER_NOT_FOUND":
      return "Pedido não encontrado. A lista foi atualizada.";
    case "SALE_ALREADY_EXISTS":
      return "Esta venda já foi gravada. A lista foi atualizada.";
    case "REVISION_CONFLICT":
      return "Outra sessão alterou os dados. Nada foi gravado; carregue a revisão atual e tente de novo.";
    case "INVALID_REQUEST":
      return "Dados inválidos. Confira os campos e tente de novo.";
    case "UNSAVED_CHANGES":
      return "Aguarde a gravação das alterações em andamento antes de aprovar.";
    default:
      return "Não foi possível concluir. Nada foi alterado; tente de novo.";
  }
}

/** Tempo restante até o vencimento da reserva, em texto curto. */
export function timeLeft(expiresAt: string, now = Date.now()) {
  const ms = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return "Vencido";
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}min`;
  return `${minutes}min`;
}
