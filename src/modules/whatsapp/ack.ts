/**
 * Mapeamento de ack/receipt do WhatsApp para o status persistido.
 * Regra central: status nunca regride (READ não volta para SENT) e
 * update sem status não é ack — é ignorado, não vira PENDING.
 */

export const MESSAGE_STATUS_RANK: Record<string, number> = {
    PENDING: 0,
    SENT: 1,
    DELIVERED: 2,
    READ: 3,
    FAILED: 4,
};

/** Status numérico do Baileys (proto.WebMessageInfo.Status) → status interno. */
export function mapAckStatus(raw: number | null | undefined): string | null {
    switch (raw) {
        case 0:
            return "PENDING";
        case 1:
            return "SENT";
        case 2:
            return "DELIVERED";
        case 3:
        case 4: // PLAYED
            return "READ";
        default:
            return null;
    }
}

/** Receipt por usuário → status interno (lido/tocado vence entregue). */
export function mapReceiptStatus(receipt: {
    receiptTimestamp?: unknown;
    readTimestamp?: unknown;
    playedTimestamp?: unknown;
} | null | undefined): string | null {
    if (!receipt) return null;
    if (receipt.readTimestamp || receipt.playedTimestamp) return "READ";
    if (receipt.receiptTimestamp) return "DELIVERED";
    return null;
}

/** True se `next` avança (ou confirma) o status atual sem regredir. */
export function shouldAdvanceStatus(current: string | null | undefined, next: string): boolean {
    if (!current) return true;
    if (current === "FAILED") return false;
    return (MESSAGE_STATUS_RANK[next] ?? -1) >= (MESSAGE_STATUS_RANK[current] ?? -1);
}
