import { z } from "zod";
import { validateInteractive, type InteractivePayload } from "@/modules/whatsapp/interactive";

/**
 * Payload público de mensagem interativa (botões/lista/enquete), compartilhado
 * entre a API v1 e o teste do painel:
 * - botões:  { to, text, footer?, title?, format?: button|button_legacy,
 *              header_media?: { type, url, mimetype?, file_name? },
 *              buttons: [{ id, title, type?, url?, copy_code?, phone? }] }
 *              (copy exige header_media imagem/documento)
 * - lista:   { to, text, footer?, title?, list: { button_text, sections } }
 * - enquete: { to, text, poll: { options: [...], selectable_count? } }
 * - carrossel: { to, text, carousel: { cards: [{ text, header_media(image), buttons }] } }
 * - pix:     { to, text, pix: { pix_type, pix_key, pix_name } }
 * - cobrança:{ to, text, request_payment: { amount_cents, pix_key(copia e cola), pix_name } }
 * Resposta de envio interativo é QUEUED/PENDING até o ack casar.
 */
const headerMediaSchema = z.object({
    type: z.enum(["image", "video", "document"]),
    url: z.string().url(),
    mimetype: z.string().max(100).optional(),
    file_name: z.string().max(120).optional(),
});

const buttonSchema = z.object({
    id: z.string().min(1).max(64),
    title: z.string().min(1).max(20),
    type: z.enum(["reply", "url", "copy", "call"]).optional(),
    url: z.string().url().optional(),
    copy_code: z.string().min(1).max(1024).optional(),
    phone: z.string().regex(/^\+?[\d\s()-]{8,20}$/).optional(),
});

export const interactiveFieldsSchema = {
    title: z.string().max(60).optional(),
    footer: z.string().max(60).optional(),
    format: z.enum(["button", "button_legacy"]).optional(),
    header_media: headerMediaSchema.optional(),
    buttons: z
        .array(
            z.object({
                id: z.string().min(1).max(64),
                title: z.string().min(1).max(20),
                type: z.enum(["reply", "url", "copy", "call"]).optional(),
                url: z.string().url().optional(),
                // Pix copia e cola passa de 150 caracteres: limite generoso.
                copy_code: z.string().min(1).max(1024).optional(),
                // Aceita +55 (48) 99999-9999; normalizado para dígitos abaixo.
                phone: z.string().regex(/^\+?[\d\s()-]{8,20}$/).optional(),
            })
        )
        .min(1)
        .max(3)
        .optional(),
    list: z
        .object({
            button_text: z.string().min(1).max(20),
            sections: z
                .array(
                    z.object({
                        title: z.string().max(24).optional(),
                        rows: z
                            .array(
                                z.object({
                                    id: z.string().min(1).max(64),
                                    title: z.string().min(1).max(24),
                                    description: z.string().max(72).optional(),
                                })
                            )
                            .min(1),
                    })
                )
                .min(1)
                .max(10),
        })
        .optional(),
    poll: z
        .object({
            options: z.array(z.string().min(1).max(100)).min(2).max(12),
            selectable_count: z.number().int().min(1).max(12).optional(),
        })
        .optional(),
    carousel: z
        .object({
            cards: z
                .array(
                    z.object({
                        text: z.string().min(1).max(1024),
                        title: z.string().max(60).optional(),
                        footer: z.string().max(60).optional(),
                        header_media: headerMediaSchema,
                        buttons: z.array(buttonSchema).min(1).max(3),
                    })
                )
                .min(1)
                .max(10),
        })
        .optional(),
    pix: z
        .object({
            pix_type: z.enum(["CPF", "CNPJ", "PHONE", "EMAIL", "EVP"]),
            pix_key: z.string().min(3).max(256),
            pix_name: z.string().min(1).max(60),
        })
        .optional(),
    request_payment: z
        .object({
            amount_cents: z.number().int().positive(),
            pix_key: z.string().min(10).max(1024),
            pix_name: z.string().min(1).max(60),
            reference_id: z.string().max(64).optional(),
            item_name: z.string().max(60).optional(),
        })
        .optional(),
};

type InteractiveFields = {
    text?: string;
    title?: string;
    footer?: string;
    format?: "button" | "button_legacy";
    header_media?: { type: "image" | "video" | "document"; url: string; mimetype?: string; file_name?: string };
    buttons?: { id: string; title: string; type?: "reply" | "url" | "copy" | "call"; url?: string; copy_code?: string; phone?: string }[];
    list?: { button_text: string; sections: { title?: string; rows: { id: string; title: string; description?: string }[] }[] };
    poll?: { options: string[]; selectable_count?: number };
    carousel?: { cards: { text: string; title?: string; footer?: string; header_media: { type: "image" | "video" | "document"; url: string; mimetype?: string; file_name?: string }; buttons: { id: string; title: string; type?: "reply" | "url" | "copy" | "call"; url?: string; copy_code?: string; phone?: string }[] }[] };
    pix?: { pix_type: "CPF" | "CNPJ" | "PHONE" | "EMAIL" | "EVP"; pix_key: string; pix_name: string };
    request_payment?: { amount_cents: number; pix_key: string; pix_name: string; reference_id?: string; item_name?: string };
};

const normalizeButtons = (buttons: NonNullable<InteractiveFields["buttons"]>) =>
    buttons.map((b) => ({
        ...b,
        url: b.url?.trim(),
        copy_code: b.copy_code?.trim(),
        phone: b.phone?.replace(/\D/g, ""),
    }));

/** Monta o payload do motor a partir dos campos públicos; null = não é interativo. */
export function toInteractivePayload(body: InteractiveFields): { payload: InteractivePayload } | { error: string } | null {
    const kinds = [
        body.buttons ? "buttons" : null,
        body.list ? "list" : null,
        body.poll ? "poll" : null,
        body.carousel ? "carousel" : null,
        body.pix ? "pix" : null,
        body.request_payment ? "request_payment" : null,
    ].filter(Boolean);
    if (kinds.length === 0) return null;
    if (kinds.length > 1) return { error: "Informe apenas um de: buttons, list, poll, carousel, pix ou request_payment" };
    if (!body.text) return { error: "Mensagem interativa exige o campo text" };

    let payload: InteractivePayload;
    if (body.buttons) {
        payload = {
            kind: "buttons",
            text: body.text,
            title: body.title,
            footer: body.footer,
            format: body.format,
            header_media: body.header_media,
            buttons: normalizeButtons(body.buttons),
        };
    } else if (body.list) {
        payload = {
            kind: "list",
            text: body.text,
            title: body.title,
            footer: body.footer,
            button_text: body.list.button_text,
            sections: body.list.sections,
        };
    } else if (body.poll) {
        payload = { kind: "poll", text: body.text, options: body.poll.options, selectable_count: body.poll.selectable_count };
    } else if (body.carousel) {
        payload = {
            kind: "carousel",
            text: body.text,
            cards: body.carousel.cards.map((card) => ({ ...card, buttons: normalizeButtons(card.buttons) })),
        };
    } else if (body.pix) {
        payload = { kind: "pix", text: body.text, footer: body.footer, ...body.pix };
    } else {
        payload = { kind: "request_payment", text: body.text, footer: body.footer, ...body.request_payment! };
    }

    const error = validateInteractive(payload);
    return error ? { error } : { payload };
}
