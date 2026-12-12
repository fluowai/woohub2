import { z } from "zod";
import { validateInteractive, type InteractivePayload } from "@/modules/whatsapp/interactive";

/**
 * Payload público de mensagem interativa (botões/lista/enquete), compartilhado
 * entre a API v1 e o teste do painel:
 * - botões:  { to, text, footer?, title?, buttons: [{ id, title, type?, url?, copy_code?, phone? }] }
 * - lista:   { to, text, footer?, title?, list: { button_text, sections: [{ title?, rows: [{ id, title, description? }] }] } }
 * - enquete: { to, text, poll: { options: [...], selectable_count? } }
 */
export const interactiveFieldsSchema = {
    title: z.string().max(60).optional(),
    footer: z.string().max(60).optional(),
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
};

type InteractiveFields = {
    text?: string;
    title?: string;
    footer?: string;
    buttons?: { id: string; title: string; type?: "reply" | "url" | "copy" | "call"; url?: string; copy_code?: string; phone?: string }[];
    list?: { button_text: string; sections: { title?: string; rows: { id: string; title: string; description?: string }[] }[] };
    poll?: { options: string[]; selectable_count?: number };
};

/** Monta o payload do motor a partir dos campos públicos; null = não é interativo. */
export function toInteractivePayload(body: InteractiveFields): { payload: InteractivePayload } | { error: string } | null {
    const kinds = [body.buttons ? "buttons" : null, body.list ? "list" : null, body.poll ? "poll" : null].filter(Boolean);
    if (kinds.length === 0) return null;
    if (kinds.length > 1) return { error: "Informe apenas um de: buttons, list ou poll" };
    if (!body.text) return { error: "Mensagem interativa exige o campo text" };

    let payload: InteractivePayload;
    if (body.buttons) {
        payload = {
            kind: "buttons",
            text: body.text,
            title: body.title,
            footer: body.footer,
            buttons: body.buttons.map((b) => ({
                ...b,
                url: b.url?.trim(),
                copy_code: b.copy_code?.trim(),
                phone: b.phone?.replace(/\D/g, ""),
            })),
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
    } else {
        payload = { kind: "poll", text: body.text, options: body.poll!.options, selectable_count: body.poll!.selectable_count };
    }

    const error = validateInteractive(payload);
    return error ? { error } : { payload };
}
