import { describe, it, expect, vi } from "vitest";
import {
    buildInteractiveContent,
    buildNativeFlowButtons,
    interactiveAdditionalNodes,
    redactInteractive,
    sendInteractive,
    summarizeInteractive,
    validateInteractive,
} from "@/modules/whatsapp/interactive";
import { mapAckStatus, mapReceiptStatus, shouldAdvanceStatus } from "@/modules/whatsapp/ack";
import { toInteractivePayload } from "@/lib/v1/interactive-payload";

const JID = "554888003260@s.whatsapp.net";
const IMG = { type: "image" as const, url: "https://exemplo.com/capa.jpg" };

describe("ack: status nunca regride, update sem status não é ack", () => {
    it("mapeia status numérico e receipt", () => {
        expect(mapAckStatus(0)).toBe("PENDING");
        expect(mapAckStatus(1)).toBe("SENT");
        expect(mapAckStatus(2)).toBe("DELIVERED");
        expect(mapAckStatus(3)).toBe("READ");
        expect(mapAckStatus(4)).toBe("READ");
        expect(mapAckStatus(undefined)).toBeNull();
        expect(mapAckStatus(null)).toBeNull();
        expect(mapReceiptStatus({ receiptTimestamp: 1 })).toBe("DELIVERED");
        expect(mapReceiptStatus({ receiptTimestamp: 1, readTimestamp: 2 })).toBe("READ");
        expect(mapReceiptStatus({})).toBeNull();
        expect(mapReceiptStatus(null)).toBeNull();
    });

    it("só avança; FAILED é terminal", () => {
        expect(shouldAdvanceStatus("PENDING", "SENT")).toBe(true);
        expect(shouldAdvanceStatus("READ", "DELIVERED")).toBe(false);
        expect(shouldAdvanceStatus("DELIVERED", "PENDING")).toBe(false);
        expect(shouldAdvanceStatus("FAILED", "READ")).toBe(false);
        expect(shouldAdvanceStatus(null, "SENT")).toBe(true);
    });
});

describe("matriz de formatos", () => {
    it("button_legacy: só reply, buttonsMessage clássica, sem nó native_flow", () => {
        const payload = {
            kind: "buttons" as const, format: "button_legacy" as const, text: "Confirma?",
            title: "WooTech", footer: "Toque",
            buttons: [{ id: "sim", title: "Sim" }, { id: "nao", title: "Não" }],
        };
        expect(validateInteractive(payload)).toBeNull();
        const content = buildInteractiveContent(payload);
        expect(content.interactiveMessage).toBeUndefined();
        expect(content.buttonsMessage).toMatchObject({ contentText: "Confirma?", footerText: "Toque", headerType: 2, text: "WooTech" });
        expect(content.buttonsMessage?.buttons).toEqual([
            { buttonId: "sim", buttonText: { displayText: "Sim" }, type: 1 },
            { buttonId: "nao", buttonText: { displayText: "Não" }, type: 1 },
        ]);
        expect(interactiveAdditionalNodes(JID, payload)).toEqual([]);
        expect(validateInteractive({
            ...payload, buttons: [{ id: "site", title: "Site", type: "url" as const, url: "https://exemplo.com" }],
        })).toMatch(/button_legacy só aceita/);
        expect(validateInteractive({ ...payload, header_media: IMG })).toMatch(/não aceita header_media/);
    });

    it("button com header de mídia: proto carrega imageMessage/documentMessage", () => {
        const payload = {
            kind: "buttons" as const, text: "Pague", header_media: IMG,
            buttons: [{ id: "pix", title: "Copiar Pix", type: "copy" as const, copy_code: "000201pix" }],
        };
        expect(validateInteractive(payload)).toBeNull();
        const content = buildInteractiveContent(payload, { imageMessage: { url: "https://mmg.whatsapp.net/x", mimetype: "image/jpeg" } });
        expect(content.interactiveMessage?.header).toMatchObject({ hasMediaAttachment: true });
        expect(content.interactiveMessage?.header?.imageMessage?.mimetype).toBe("image/jpeg");
        // copy com vídeo no header não basta (regra: imagem/documento)
        expect(validateInteractive({ ...payload, header_media: { type: "video" as const, url: "https://exemplo.com/v.mp4" } })).toMatch(/header_media/);
    });

    it("carrossel: imagem obrigatória por cartão, cards no proto", () => {
        const card = { text: "Plano Pro", header_media: IMG, buttons: [{ id: "quero", title: "Quero" }] };
        const payload = { kind: "carousel" as const, text: "Planos", cards: [card, { ...card, text: "Plano Start" }] };
        expect(validateInteractive(payload)).toBeNull();
        expect(validateInteractive({ ...payload, cards: [{ ...card, header_media: undefined as any }] })).toMatch(/imagem/);
        const content = buildInteractiveContent(payload, undefined, [
            { imageMessage: { mimetype: "image/jpeg" } },
            { imageMessage: { mimetype: "image/jpeg" } },
        ]);
        const cards = content.interactiveMessage?.carouselMessage?.cards;
        expect(cards).toHaveLength(2);
        expect(cards?.[0].header?.hasMediaAttachment).toBe(true);
        expect(cards?.[0].nativeFlowMessage?.buttons?.[0].name).toBe("quick_reply");
        const nodes = interactiveAdditionalNodes(JID, payload);
        expect(nodes[0].content[0].content[0].attrs.name).toBe("mixed");
    });

    it("pix nativo: payment_info + biz native_flow_name", () => {
        const payload = { kind: "pix" as const, text: "Pague no Pix", pix_type: "EMAIL" as const, pix_key: "loja@exemplo.com", pix_name: "WooTech" };
        expect(validateInteractive(payload)).toBeNull();
        const [btn] = buildNativeFlowButtons(payload);
        expect(btn.name).toBe("payment_info");
        expect(JSON.parse(btn.buttonParamsJson)).toEqual({
            payment_settings: [{ type: "pix_static_code", pix_static_code: { merchant_name: "WooTech", key: "loja@exemplo.com", key_type: "EMAIL" } }],
        });
        expect(interactiveAdditionalNodes(JID, payload)).toEqual([{ tag: "biz", attrs: { native_flow_name: "payment_info" } }]);
    });

    it("request_payment: review_and_pay com valor em centavos/offset", () => {
        const payload = {
            kind: "request_payment" as const, text: "Cobrança WooChat", amount_cents: 14900,
            pix_key: "00020126580014BR.GOV.BCB.PIX-copia-e-cola", pix_name: "WooTech", reference_id: "pedido-1",
        };
        expect(validateInteractive(payload)).toBeNull();
        expect(validateInteractive({ ...payload, amount_cents: 0 })).toMatch(/amount_cents/);
        const [btn] = buildNativeFlowButtons(payload);
        expect(btn.name).toBe("review_and_pay");
        const params = JSON.parse(btn.buttonParamsJson);
        expect(params).toMatchObject({ currency: "BRL", total_amount: { value: 14900, offset: 100 }, reference_id: "pedido-1", type: "pix" });
        expect(params.payment_settings[0].pix_static_code.key).toBe(payload.pix_key);
        expect(interactiveAdditionalNodes(JID, payload)).toEqual([{ tag: "biz", attrs: { native_flow_name: "review_and_pay" } }]);
    });

    it("payload público monta os novos formatos e rejeita mistura", () => {
        const pix = toInteractivePayload({ text: "Pix", pix: { pix_type: "EVP", pix_key: "chave-aleatoria", pix_name: "WooTech" } });
        expect(pix && "payload" in pix && pix.payload.kind).toBe("pix");
        const legacy = toInteractivePayload({ text: "Oi", format: "button_legacy", buttons: [{ id: "sim", title: "Sim" }] });
        expect(legacy && "payload" in legacy && legacy.payload.kind === "buttons" && legacy.payload.format).toBe("button_legacy");
        const mixed = toInteractivePayload({
            text: "Oi", buttons: [{ id: "sim", title: "Sim" }],
            pix: { pix_type: "EVP", pix_key: "chave-aleatoria", pix_name: "WooTech" },
        });
        expect(mixed && "error" in mixed).toBe(true);
    });

    it("redação: copy_code/chave Pix/telefone fora de log e persistência", () => {
        const payload = {
            kind: "buttons" as const, text: "Pague", header_media: { type: "document" as const, url: "https://exemplo.com/p.pdf?token=segredo" },
            buttons: [{ id: "pix", title: "Copiar", type: "copy" as const, copy_code: "CODIGO-SECRETO" }],
        };
        const redacted = JSON.stringify(redactInteractive(payload));
        expect(redacted).not.toContain("CODIGO-SECRETO");
        expect(redacted).not.toContain("segredo");
        expect(JSON.stringify(summarizeInteractive(payload))).not.toContain("CODIGO-SECRETO");
        const pix = { kind: "pix" as const, text: "Pix", pix_type: "CPF" as const, pix_key: "12345678901", pix_name: "WooTech" };
        expect(JSON.stringify(redactInteractive(pix))).not.toContain("12345678901");
    });

    it("sendInteractive: onQueued antes do relay, retorno QUEUED (não SENT)", async () => {
        const order: string[] = [];
        const socket = {
            user: { id: "5547999999999@s.whatsapp.net" },
            relayMessage: vi.fn(async () => { order.push("relay"); }),
            sendMessage: vi.fn(async () => ({ key: { id: "POLL1" } })),
        };
        const result = await sendInteractive(socket, JID, {
            kind: "buttons", format: "button_legacy", text: "Confirma?", buttons: [{ id: "sim", title: "Sim" }],
        }, { sessionId: "teste-1", onQueued: async (keyId) => { order.push(`queued:${keyId}`); } });
        expect(order).toEqual([`queued:${result.key.id}`, "relay"]);
        expect(result.status).toBe("QUEUED");
        const [, message, options] = socket.relayMessage.mock.calls[0] as any[];
        expect(message.buttonsMessage.contentText).toBe("Confirma?");
        expect(options.additionalNodes).toEqual([]);
    });
});
