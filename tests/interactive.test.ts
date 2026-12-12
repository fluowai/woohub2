import { describe, it, expect, vi } from "vitest";
import {
    buildNativeFlowButtons,
    buildInteractiveContent,
    interactiveAdditionalNodes,
    validateInteractive,
    sendInteractive,
} from "@/modules/whatsapp/interactive";

describe("botões interativos (native flow)", () => {
    it("quick_reply/url/copy/call viram native flow com params certos", () => {
        const buttons = buildNativeFlowButtons({
            kind: "buttons",
            text: "Escolha",
            buttons: [
                { id: "sim", title: "Sim" },
                { id: "site", title: "Abrir site", type: "url", url: "https://exemplo.com" },
                { id: "cupom", title: "Copiar cupom", type: "copy", copy_code: "ABC123" },
                { id: "ligar", title: "Ligar", type: "call", phone: "5511999999999" },
            ],
        });
        expect(buttons.map((b) => b.name)).toEqual(["quick_reply", "cta_url", "cta_copy", "cta_call"]);
        expect(JSON.parse(buttons[0].buttonParamsJson)).toEqual({ display_text: "Sim", id: "sim" });
        expect(JSON.parse(buttons[1].buttonParamsJson)).toMatchObject({ url: "https://exemplo.com", merchant_url: "https://exemplo.com" });
        expect(JSON.parse(buttons[2].buttonParamsJson)).toMatchObject({ copy_code: "ABC123" });
        expect(JSON.parse(buttons[3].buttonParamsJson)).toMatchObject({ phone_number: "+5511999999999" });
    });

    it("lista vira single_select e omite description vazia", () => {
        const [button] = buildNativeFlowButtons({
            kind: "list",
            text: "Cardápio",
            button_text: "Ver opções",
            sections: [{ title: "Lanches", rows: [{ id: "x-burger", title: "X-Burger" }, { id: "pizza", title: "Pizza", description: "8 fatias" }] }],
        });
        expect(button.name).toBe("single_select");
        const params = JSON.parse(button.buttonParamsJson);
        expect(params.title).toBe("Ver opções");
        expect(params.sections[0].rows[0]).toEqual({ id: "x-burger", title: "X-Burger" });
        expect(params.sections[0].rows[1].description).toBe("8 fatias");
    });

    it("conteúdo é interactiveMessage puro, sem viewOnce (wrapper some no aparelho)", () => {
        const content = buildInteractiveContent({
            kind: "buttons", text: "Oi", title: "Título", footer: "Rodapé",
            buttons: [{ id: "ok", title: "OK" }],
        });
        const interactive = content.interactiveMessage;
        expect(content.viewOnceMessage).toBeUndefined();
        expect(interactive?.body?.text).toBe("Oi");
        expect(interactive?.header).toMatchObject({ title: "Título", hasMediaAttachment: false });
        expect(interactive?.footer?.text).toBe("Rodapé");
        expect(interactive?.nativeFlowMessage?.buttons).toHaveLength(1);

        const bare = buildInteractiveContent({ kind: "buttons", text: "Oi", buttons: [{ id: "ok", title: "OK" }] });
        expect(bare.interactiveMessage?.header).toBeUndefined();
        expect(() => buildInteractiveContent({ kind: "poll", text: "?", options: ["a", "b"] })).toThrow();
    });

    it("nós biz/bot: privado leva bot, grupo não", () => {
        const priv = interactiveAdditionalNodes("5511999999999@s.whatsapp.net");
        expect(priv.map((n: any) => n.tag)).toEqual(["biz", "bot"]);
        expect(priv[1].attrs).toEqual({ biz_bot: "1" });
        expect(priv[0].content[0]).toMatchObject({ tag: "interactive", attrs: { type: "native_flow", v: "1" } });
        expect(priv[0].content[0].content[0]).toMatchObject({ tag: "native_flow", attrs: { v: "9", name: "mixed" } });

        const group = interactiveAdditionalNodes("120363000000000000@g.us");
        expect(group.map((n: any) => n.tag)).toEqual(["biz"]);
    });

    it("validação rejeita payloads fora do limite do WhatsApp", () => {
        expect(validateInteractive({ kind: "buttons", text: "Oi", buttons: [{ id: "a", title: "A" }] })).toBeNull();
        expect(validateInteractive({
            kind: "buttons", text: "Oi",
            buttons: [1, 2, 3, 4].map((n) => ({ id: `b${n}`, title: `B${n}` })),
        })).toMatch(/1 e 3/);
        expect(validateInteractive({
            kind: "buttons", text: "Oi",
            buttons: [{ id: "a", title: "A" }, { id: "a", title: "B" }],
        })).toMatch(/únicos/);
        expect(validateInteractive({
            kind: "buttons", text: "Oi",
            buttons: [{ id: "a", title: "título com mais de vinte" }],
        })).toMatch(/20/);
        expect(validateInteractive({
            kind: "buttons", text: "Oi",
            buttons: [{ id: "a", title: "A", type: "url", url: "http://exemplo.com" }],
        })).toMatch(/https/);
        expect(validateInteractive({
            kind: "list", text: "Oi", button_text: "Ver",
            sections: [{ rows: Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, title: `R${i}` })) }],
        })).toMatch(/10/);
        expect(validateInteractive({ kind: "poll", text: "?", options: ["só uma"] })).toMatch(/2 e 12/);
        expect(validateInteractive({ kind: "poll", text: "?", options: ["a", "a"] })).toMatch(/únicas/);
        // Pix copia e cola (longo) cabe no botão copiar; telefone formatado é aceito
        const pix = "00020126580014BR.GOV.BCB.PIX0136" + "a".repeat(140) + "5204000053039865802BR6304ABCD";
        expect(validateInteractive({
            kind: "buttons", text: "Pague no Pix",
            buttons: [
                { id: "pix", title: "Copiar Pix", type: "copy", copy_code: pix },
                { id: "ligar", title: "Ligar", type: "call", phone: "+55 (48) 99999-9999" },
            ],
        })).toBeNull();
        // 3 ações ou ação+resposta: WhatsApp descarta em silêncio, rejeitar
        expect(validateInteractive({
            kind: "buttons", text: "Oi",
            buttons: [
                { id: "pix", title: "Copiar", type: "copy", copy_code: "x" },
                { id: "ligar", title: "Ligar", type: "call", phone: "5548999999999" },
                { id: "site", title: "Link", type: "url", url: "https://wootech.com.br" },
            ],
        })).toMatch(/2 botões de ação/);
        expect(validateInteractive({
            kind: "buttons", text: "Oi",
            buttons: [
                { id: "ok", title: "Confirmar" },
                { id: "site", title: "Link", type: "url", url: "https://wootech.com.br" },
            ],
        })).toMatch(/não podem misturar/);
        expect(validateInteractive({
            kind: "buttons", text: "Oi",
            buttons: [{ id: "pix", title: "Copiar", type: "copy", copy_code: "x".repeat(1025) }],
        })).toMatch(/1024/);
    });

    it("sendInteractive faz relay com additionalNodes; enquete usa sendMessage", async () => {
        const socket = {
            user: { id: "5511888888888@s.whatsapp.net" },
            relayMessage: vi.fn(async () => {}),
            sendMessage: vi.fn(async () => ({ key: { id: "POLL1" } })),
        };
        const result = await sendInteractive(socket, "5511999999999@s.whatsapp.net", {
            kind: "buttons", text: "Oi", buttons: [{ id: "sim", title: "Sim" }],
        });
        expect(socket.relayMessage).toHaveBeenCalledTimes(1);
        const [jid, message, options] = socket.relayMessage.mock.calls[0] as any[];
        expect(jid).toBe("5511999999999@s.whatsapp.net");
        expect(message.interactiveMessage.body.text).toBe("Oi");
        expect(message.viewOnceMessage).toBeFalsy();
        expect(options.messageId).toBe(result.key.id);
        expect(options.additionalNodes.map((n: any) => n.tag)).toEqual(["biz", "bot"]);

        const poll = await sendInteractive(socket, "5511999999999@s.whatsapp.net", {
            kind: "poll", text: "Qual?", options: ["A", "B"],
        });
        expect(socket.sendMessage).toHaveBeenCalledWith("5511999999999@s.whatsapp.net", {
            poll: { name: "Qual?", values: ["A", "B"], selectableCount: 1 },
        });
        expect(poll.key.id).toBe("POLL1");
    });
});
