import { generateMessageID, generateWAMessageFromContent, prepareWAMessageMedia, proto } from "@whiskeysockets/baileys";
import { logger } from "@/lib/logger";
import { safeFetch } from "@/lib/security/ssrf";

/**
 * Instrumentação de envio interativo (2026-12-13): cada relay gera log
 * estruturado `woohub.send` com key_id, tipo e nós — sem conteúdo
 * sensível (copy_code, URL e telefone nunca entram no log; JID vai
 * mascarado). relayMessage só escreve a stanza no socket: NÃO é ack
 * do servidor nem entrega. O status honesto pós-relay é PENDING até
 * messages.update/message-receipt.update casar pelo key_id no store.
 */
export function maskJid(jid: string): string {
    const [user, domain] = jid.split("@");
    const masked = user.length > 6 ? `${user.slice(0, 4)}***${user.slice(-2)}` : "***";
    return domain ? `${masked}@${domain}` : masked;
}

export function summarizeInteractive(payload: InteractivePayload): Record<string, unknown> {
    if (payload.kind === "buttons") {
        return {
            kind: "buttons",
            format: payload.format ?? "button",
            buttons: buildNativeFlowButtons(payload).map((b) => b.name),
            has_title: !!payload.title,
            has_footer: !!payload.footer,
            header_media: payload.header_media?.type ?? null,
        };
    }
    if (payload.kind === "list") {
        return {
            kind: "list",
            sections: payload.sections.length,
            rows: payload.sections.reduce((n, s) => n + s.rows.length, 0),
        };
    }
    if (payload.kind === "carousel") {
        return { kind: "carousel", cards: payload.cards.length };
    }
    if (payload.kind === "pix") {
        return { kind: "pix", pix_type: payload.pix_type };
    }
    if (payload.kind === "request_payment") {
        return { kind: "request_payment", amount_cents: payload.amount_cents };
    }
    return { kind: "poll", options: payload.options.length };
}

/**
 * Cópia do payload para persistência/auditoria sem segredos: copy_code,
 * chave Pix, telefone e query de URL de mídia nunca vão ao banco/log.
 */
export function redactInteractive(payload: InteractivePayload): Record<string, unknown> {
    const clone = JSON.parse(JSON.stringify(payload)) as any;
    const scrubButtons = (buttons: any[] = []) => {
        for (const b of buttons) {
            if (b.copy_code) b.copy_code = "***";
            if (b.phone) b.phone = "***";
        }
    };
    scrubButtons(clone.buttons);
    for (const card of clone.cards ?? []) scrubButtons(card.buttons);
    if (clone.pix_key) clone.pix_key = "***";
    const scrubMedia = (m: any) => {
        if (m?.url) {
            try {
                const u = new URL(m.url);
                m.url = `${u.origin}${u.pathname}`;
            } catch {
                m.url = "***";
            }
        }
    };
    scrubMedia(clone.header_media);
    for (const card of clone.cards ?? []) scrubMedia(card.header_media);
    return clone;
}

function logSend(phase: string, fields: Record<string, unknown>) {
    logger.info("Send", JSON.stringify({ event: "woohub.send", phase, ...fields }));
}

export type InteractiveButton = {
  id: string;
  title: string;
  type?: "reply" | "url" | "copy" | "call";
  url?: string;
  copy_code?: string;
  phone?: string;
};

export type InteractiveListRow = {
  id: string;
  title: string;
  description?: string;
};

export type InteractiveHeaderMedia = {
  type: "image" | "video" | "document";
  /** URL https pública; baixada com safeFetch (anti-SSRF) e subida ao WhatsApp. */
  url: string;
  mimetype?: string;
  file_name?: string;
};

export type InteractiveCard = {
  text: string;
  title?: string;
  footer?: string;
  /** Carrossel sempre com imagem no cabeçalho (regra UaZapi). */
  header_media: InteractiveHeaderMedia;
  buttons: InteractiveButton[];
};

/**
 * Matriz de formatos (contrato UaZapi, atrás da mesma API WooHub):
 * - buttons format=button: native_flow; copy exige header_media
 *   imagem/documento (sem isso some no WhatsApp comum desde nov/2026).
 * - buttons format=button_legacy: buttonsMessage clássica, só reply.
 * - list: listMessage clássica + nó biz>list type=product_list v=2.
 * - carousel: interactiveMessage/carouselMessage, imagem por cartão.
 * - pix: native_flow payment_info (pix_static_code).
 * - request_payment: native_flow review_and_pay (valor + copia e cola).
 * Nenhum formato é "garantido" até ack + renderização no aparelho.
 */
export type InteractivePayload =
  | {
      kind: "buttons";
      text: string;
      title?: string;
      footer?: string;
      format?: "button" | "button_legacy";
      header_media?: InteractiveHeaderMedia;
      buttons: InteractiveButton[];
    }
  | {
      kind: "list";
      text: string;
      title?: string;
      footer?: string;
      button_text: string;
      sections: { title?: string; rows: InteractiveListRow[] }[];
    }
  | { kind: "poll"; text: string; options: string[]; selectable_count?: number }
  | { kind: "carousel"; text: string; cards: InteractiveCard[] }
  | {
      kind: "pix";
      text: string;
      footer?: string;
      pix_type: "CPF" | "CNPJ" | "PHONE" | "EMAIL" | "EVP";
      pix_key: string;
      pix_name: string;
    }
  | {
      kind: "request_payment";
      text: string;
      footer?: string;
      amount_cents: number;
      /** Pix copia e cola completo. */
      pix_key: string;
      pix_name: string;
      reference_id?: string;
      item_name?: string;
    };


function validateHeaderMedia(media: InteractiveHeaderMedia | undefined): string | null {
  if (!media) return null;
  if (!["image", "video", "document"].includes(media.type)) {
    return "header_media.type deve ser image, video ou document";
  }
  if (!media.url || !/^https:\/\//.test(media.url)) {
    return "header_media.url deve ser uma URL https pública";
  }
  return null;
}

function validateButtons(
  buttons: InteractiveButton[],
  opts: { legacy?: boolean; headerMedia?: InteractiveHeaderMedia }
): string | null {
  if (!Array.isArray(buttons) || buttons.length < 1 || buttons.length > 3) {
    return "O array buttons deve conter entre 1 e 3 itens";
  }
  const ids = new Set<string>();
  for (const btn of buttons) {
    if (!btn.id || btn.id.length === 0 || btn.id.length > 64) {
      return "Cada button.id deve ter entre 1 e 64 caracteres";
    }
    if (ids.has(btn.id)) return "IDs dos botões devem ser únicos";
    ids.add(btn.id);
    if (!btn.title || btn.title.length === 0 || btn.title.length > 20) {
      return "Cada button.title deve ter entre 1 e 20 caracteres";
    }
    if (opts.legacy && btn.type && btn.type !== "reply") {
      return "button_legacy só aceita botões de resposta (reply); link/copiar/ligar vão no formato button";
    }
    if (btn.type === "url") {
      if (!btn.url || !/^https:\/\//.test(btn.url)) return "Tipo url exige campo url válido (https)";
    } else if (btn.type === "copy") {
      if (!btn.copy_code || btn.copy_code.length > 1024) {
        return "Tipo copy exige campo copy_code de 1 a 1024 caracteres (Pix copia e cola cabe)";
      }
      // Regra UaZapi (nov/2026): copy sem imagem/documento no cabeçalho
      // some no WhatsApp comum. Rejeitar aqui em vez de sumir no aparelho.
      if (!opts.headerMedia || !["image", "document"].includes(opts.headerMedia.type)) {
        return "Botão copy exige header_media de imagem ou documento (sem cabeçalho de mídia ele não aparece no WhatsApp comum); para Pix sem imagem use kind=pix ou request_payment";
      }
    } else if (btn.type === "call") {
      if (!btn.phone || !/^\d{8,15}$/.test(btn.phone.replace(/\D/g, ""))) {
        return "Tipo call exige campo phone com DDI, 8 a 15 dígitos";
      }
    }
  }
  const ctaCount = buttons.filter((b) => b.type && b.type !== "reply").length;
  const replyCount = buttons.length - ctaCount;
  if (ctaCount > 2) {
    return "No máximo 2 botões de ação (link, copiar, ligar) por mensagem; envie o restante em outra mensagem";
  }
  if (ctaCount > 0 && replyCount > 0) {
    return "Botões de ação (link, copiar, ligar) não podem misturar com botões de resposta na mesma mensagem; envie em mensagens separadas";
  }
  return null;
}

/**
 * Valida o payload interativo.
 * Retorna uma mensagem de erro em pt-BR ou null se válido.
 */
export function validateInteractive(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") {
    return "Payload inválido";
  }

  const p = payload as InteractivePayload;

  if (!p.text || p.text.length === 0 || p.text.length > 1024) {
    return "O campo text é obrigatório e deve ter entre 1 e 1024 caracteres";
  }

  switch (p.kind) {
    case "buttons": {
      if (p.format && !["button", "button_legacy"].includes(p.format)) {
        return "format deve ser button ou button_legacy";
      }
      if (p.format === "button_legacy" && p.header_media) {
        return "button_legacy não aceita header_media; mídia de cabeçalho vai no formato button";
      }
      const mediaError = validateHeaderMedia(p.header_media);
      if (mediaError) return mediaError;
      const buttonsError = validateButtons(p.buttons, {
        legacy: p.format === "button_legacy",
        headerMedia: p.header_media,
      });
      if (buttonsError) return buttonsError;
      break;
    }

    case "list": {
      if (!p.button_text || p.button_text.length === 0 || p.button_text.length > 20) {
        return "O campo button_text deve ter entre 1 e 20 caracteres";
      }

      if (!Array.isArray(p.sections) || p.sections.length < 1 || p.sections.length > 10) {
        return "O array sections deve conter entre 1 e 10 itens";
      }

      let totalRows = 0;
      const allRowIds = new Set<string>();

      for (const section of p.sections) {
        if (!Array.isArray(section.rows) || section.rows.length === 0) {
          return "Cada seção da lista deve ter ao menos 1 linha (row)";
        }
        
        for (const row of section.rows) {
          totalRows++;
          
          if (!row.id || row.id.length === 0 || row.id.length > 64) {
            return "Cada row.id deve ter entre 1 e 64 caracteres";
          }
          if (allRowIds.has(row.id)) {
            return "IDs das linhas (rows) devem ser únicos";
          }
          allRowIds.add(row.id);

          if (!row.title || row.title.length === 0 || row.title.length > 24) {
            return "Cada row.title deve ter entre 1 e 24 caracteres";
          }

          if (row.description && row.description.length > 72) {
            return "Cada row.description deve ter no máximo 72 caracteres";
          }
        }
      }

      if (totalRows < 1 || totalRows > 10) {
        return "O total de linhas (rows) em todas as seções deve ser entre 1 e 10";
      }
      break;
    }

    case "poll": {
      if (!Array.isArray(p.options) || p.options.length < 2 || p.options.length > 12) {
        return "O array options deve conter entre 2 e 12 itens";
      }

      const uniqueOpts = new Set(p.options);
      if (uniqueOpts.size !== p.options.length) {
        return "As opções do poll devem ser únicas";
      }
      for (const opt of p.options) {
        if (!opt || opt.length === 0 || opt.length > 100) {
          return "Cada opção do poll deve ter entre 1 e 100 caracteres";
        }
      }

      if (p.selectable_count !== undefined) {
        if (p.selectable_count < 1 || p.selectable_count > p.options.length) {
          return "O campo selectable_count deve ser entre 1 e o número de opções";
        }
      }
      break;
    }

    case "carousel": {
      if (!Array.isArray(p.cards) || p.cards.length < 1 || p.cards.length > 10) {
        return "O array cards deve conter entre 1 e 10 itens";
      }
      for (const card of p.cards) {
        if (!card.text || card.text.length > 1024) {
          return "Cada card.text deve ter entre 1 e 1024 caracteres";
        }
        if (!card.header_media || card.header_media.type !== "image") {
          return "Cada card do carrossel exige header_media de imagem";
        }
        const mediaError = validateHeaderMedia(card.header_media);
        if (mediaError) return mediaError;
        const buttonsError = validateButtons(card.buttons, { headerMedia: card.header_media });
        if (buttonsError) return buttonsError;
      }
      break;
    }

    case "pix": {
      if (!["CPF", "CNPJ", "PHONE", "EMAIL", "EVP"].includes(p.pix_type)) {
        return "pix_type deve ser CPF, CNPJ, PHONE, EMAIL ou EVP";
      }
      if (!p.pix_key || p.pix_key.length < 3 || p.pix_key.length > 256) {
        return "pix_key é obrigatória (3 a 256 caracteres)";
      }
      if (!p.pix_name || p.pix_name.length > 60) {
        return "pix_name é obrigatório (até 60 caracteres)";
      }
      break;
    }

    case "request_payment": {
      if (!Number.isInteger(p.amount_cents) || p.amount_cents <= 0) {
        return "amount_cents deve ser um inteiro positivo (centavos)";
      }
      if (!p.pix_key || p.pix_key.length < 10 || p.pix_key.length > 1024) {
        return "pix_key deve ser o Pix copia e cola completo";
      }
      if (!p.pix_name || p.pix_name.length > 60) {
        return "pix_name é obrigatório (até 60 caracteres)";
      }
      break;
    }

    default:
      return "Tipo de payload desconhecido";
  }

  return null;
}

/** Botões de um cartão/mensagem para Native Flow. */
export function buildButtonsNative(buttons: InteractiveButton[]): { name: string; buttonParamsJson: string }[] {
  return buttons.map((btn) => {
    let params: Record<string, any> = {};
    let name = "quick_reply";
    if (btn.type === "url") {
      name = "cta_url";
      params = { display_text: btn.title, url: btn.url, merchant_url: btn.url };
    } else if (btn.type === "copy") {
      name = "cta_copy";
      params = { display_text: btn.title, copy_code: btn.copy_code };
    } else if (btn.type === "call") {
      name = "cta_call";
      params = { display_text: btn.title, phone_number: `+${(btn.phone ?? "").replace(/\D/g, "")}` };
    } else {
      name = "quick_reply";
      params = { display_text: btn.title, id: btn.id };
    }
    return { name, buttonParamsJson: JSON.stringify(params) };
  });
}

/**
 * Constrói o array de botões para Native Flow.
 * pix = payment_info/pix_static_code; request_payment = review_and_pay
 * (valor em centavos com offset 100 + copia e cola em pix_static_code,
 * contrato UaZapi). Ambos a provar no aparelho: ack/renderização.
 */
export function buildNativeFlowButtons(payload: InteractivePayload): { name: string; buttonParamsJson: string }[] {
  if (payload.kind === "list") {
    const sections = payload.sections.map((s) => {
      const sectionObj: Record<string, any> = {};
      if (s.title && s.title.length > 0) sectionObj.title = s.title;
      sectionObj.rows = s.rows.map((r) => {
        const rowObj: Record<string, any> = { id: r.id, title: r.title };
        if (r.description && r.description.length > 0) rowObj.description = r.description;
        return rowObj;
      });
      return sectionObj;
    });
    return [{ name: "single_select", buttonParamsJson: JSON.stringify({ title: payload.button_text, sections }) }];
  }
  if (payload.kind === "buttons") return buildButtonsNative(payload.buttons);
  if (payload.kind === "pix") {
    return [{
      name: "payment_info",
      buttonParamsJson: JSON.stringify({
        payment_settings: [{
          type: "pix_static_code",
          pix_static_code: { merchant_name: payload.pix_name, key: payload.pix_key, key_type: payload.pix_type },
        }],
      }),
    }];
  }
  if (payload.kind === "request_payment") {
    const amount = { value: payload.amount_cents, offset: 100 };
    return [{
      name: "review_and_pay",
      buttonParamsJson: JSON.stringify({
        currency: "BRL",
        total_amount: amount,
        reference_id: payload.reference_id ?? `woohub-${Date.now()}`,
        type: "pix",
        order: {
          status: "pending",
          subtotal: amount,
          order_type: "ORDER",
          items: [{ name: payload.item_name ?? payload.text.slice(0, 60), amount, quantity: 1 }],
        },
        payment_settings: [{
          type: "pix_static_code",
          pix_static_code: { merchant_name: payload.pix_name, key: payload.pix_key, key_type: "EVP" },
        }],
        share_payment_status: false,
      }),
    }];
  }
  return [];
}

function headerFromMedia(
  title: string | undefined,
  mediaProto: proto.IMessage | undefined
): proto.Message.InteractiveMessage.IHeader | undefined {
  if (mediaProto?.imageMessage) {
    return { title: title ?? "", hasMediaAttachment: true, imageMessage: mediaProto.imageMessage };
  }
  if (mediaProto?.videoMessage) {
    return { title: title ?? "", hasMediaAttachment: true, videoMessage: mediaProto.videoMessage };
  }
  if (mediaProto?.documentMessage) {
    return { title: title ?? "", hasMediaAttachment: true, documentMessage: mediaProto.documentMessage };
  }
  if (title) return { title, hasMediaAttachment: false };
  return undefined;
}

/**
 * Gera o conteúdo proto IMessage da matriz de formatos.
 * headerMediaProto/cardMediaProtos = mídia já subida ao WhatsApp
 * (prepareWAMessageMedia); sem ela, header_media não entra no proto —
 * sendInteractive prepara antes do relay e falha alto se não conseguir.
 * Sem viewOnceMessage (wrapper some no aparelho).
 */
export function buildInteractiveContent(
  payload: InteractivePayload,
  headerMediaProto?: proto.IMessage,
  cardMediaProtos?: proto.IMessage[]
): proto.IMessage {
  if (payload.kind === "poll") {
    throw new Error("Poll não usa buildInteractiveContent");
  }

  if (payload.kind === "list") {
    return {
      listMessage: {
        title: payload.title ?? "",
        description: payload.text,
        buttonText: payload.button_text,
        listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
        sections: payload.sections.map((section) => ({
          title: section.title ?? "",
          rows: section.rows.map((row) => ({
            title: row.title,
            description: row.description ?? "",
            rowId: row.id,
          })),
        })),
        footerText: payload.footer ?? "",
      },
    };
  }

  if (payload.kind === "buttons" && payload.format === "button_legacy") {
    return {
      buttonsMessage: {
        contentText: payload.text,
        footerText: payload.footer ?? "",
        headerType: payload.title
          ? proto.Message.ButtonsMessage.HeaderType.TEXT
          : proto.Message.ButtonsMessage.HeaderType.EMPTY,
        text: payload.title ?? "",
        buttons: payload.buttons.map((btn) => ({
          buttonId: btn.id,
          buttonText: { displayText: btn.title },
          type: proto.Message.ButtonsMessage.Button.Type.RESPONSE,
        })),
      },
    };
  }

  if (payload.kind === "carousel") {
    return {
      interactiveMessage: {
        body: { text: payload.text },
        carouselMessage: {
          messageVersion: 1,
          cards: payload.cards.map((card, i) => ({
            body: { text: card.text },
            footer: card.footer ? { text: card.footer } : undefined,
            header: headerFromMedia(card.title, cardMediaProtos?.[i]),
            nativeFlowMessage: { buttons: buildButtonsNative(card.buttons), messageVersion: 1 },
          })),
        },
      },
    };
  }

  const interactiveMessage: proto.Message.IInteractiveMessage = {
    body: { text: payload.text },
    nativeFlowMessage: { buttons: buildNativeFlowButtons(payload), messageVersion: 1 },
  };
  const header = headerFromMedia(
    payload.kind === "buttons" ? payload.title : undefined,
    headerMediaProto
  );
  if (header) interactiveMessage.header = header;
  const footer = "footer" in payload ? payload.footer : undefined;
  if (footer) interactiveMessage.footer = { text: footer };
  return { interactiveMessage };
}

/**
 * Nós adicionais do relay por formato:
 * - list: biz>list type=product_list v=2 (formato Evolution; o biz
 *   hospedado Meta da v3 sumiu no aparelho).
 * - button_legacy: nenhum nó native_flow (buttonsMessage clássica).
 * - pix/request_payment: biz com native_flow_name=<nome do fluxo>.
 * - button/carousel: biz>interactive>native_flow v=9 name=<primeiro
 *   botão> (carousel: mixed); nó bot biz_bot=1 no privado.
 */
export function interactiveAdditionalNodes(jid: string, payload?: InteractivePayload): any[] {
  const isGroup = jid.endsWith("@g.us");

  if (payload?.kind === "list") {
    return [
      {
        tag: "biz",
        attrs: {},
        content: [{ tag: "list", attrs: { type: "product_list", v: "2" } }],
      },
    ];
  }

  if (payload?.kind === "buttons" && payload.format === "button_legacy") {
    return [];
  }

  if (payload?.kind === "pix" || payload?.kind === "request_payment") {
    const name = buildNativeFlowButtons(payload)[0]?.name;
    return [{ tag: "biz", attrs: { native_flow_name: name } }];
  }

  const firstButtonName =
    payload?.kind === "buttons" ? buildNativeFlowButtons(payload)[0]?.name : undefined;

  const baseNodes: any[] = [
    {
      tag: "biz",
      attrs: {},
      content: [
        {
          tag: "interactive",
          attrs: { type: "native_flow", v: "1" },
          content: [
            {
              tag: "native_flow",
              attrs: { v: "9", name: firstButtonName ?? "mixed" },
            },
          ],
        },
      ],
    },
  ];

  if (!isGroup) {
    baseNodes.push({ tag: "bot", attrs: { biz_bot: "1" } });
  }

  return baseNodes;
}

/** Baixa (anti-SSRF) e sobe a mídia de cabeçalho ao WhatsApp. */
async function prepareHeaderMedia(
  socket: any,
  media: InteractiveHeaderMedia
): Promise<proto.IMessage> {
  if (typeof socket.waUploadToServer !== "function") {
    throw new Error("Socket sem waUploadToServer: não dá para subir mídia de cabeçalho");
  }
  const res = await safeFetch(media.url, {
    method: "GET",
    timeoutMs: 30_000,
    maxBytes: 16 * 1024 * 1024,
  });
  if (!res.ok || res.truncated || res.buffer.length === 0) {
    throw new Error(`Falha ao baixar header_media (${res.status})`);
  }
  const content: any =
    media.type === "image"
      ? { image: res.buffer, mimetype: media.mimetype }
      : media.type === "video"
        ? { video: res.buffer, mimetype: media.mimetype }
        : {
            document: res.buffer,
            mimetype: media.mimetype || "application/octet-stream",
            fileName: media.file_name || "documento",
          };
  return prepareWAMessageMedia(content, { upload: socket.waUploadToServer });
}

export type SendInteractiveResult = {
  key: { id: string; remoteJid: string; fromMe: boolean };
  /** QUEUED = stanza escrita no socket, SEM ack do servidor ainda. */
  status: "QUEUED";
  content: proto.IMessage | null;
};

/**
 * Envia a mensagem interativa via socket.
 * onQueued(keyId, content) roda ANTES do relay (persistir PENDING com o
 * key_id real); se o relay lançar, o chamador marca FAILED. Retorno é
 * QUEUED honesto: SENT/DELIVERED/READ só via ack casado no store.
 */
export async function sendInteractive(
  socket: any,
  jid: string,
  payload: InteractivePayload,
  opts?: {
    sessionId?: string;
    onQueued?: (keyId: string, content: proto.IMessage | null) => Promise<void> | void;
  }
): Promise<SendInteractiveResult> {
  const startedAt = Date.now();
  const base = {
    session: opts?.sessionId,
    to: maskJid(jid),
    ts: new Date(startedAt).toISOString(),
    ...summarizeInteractive(payload),
  };

  if (payload.kind === "poll") {
    const pollKeyId = generateMessageID();
    logSend("send_start", { ...base, key_id: pollKeyId });
    await opts?.onQueued?.(pollKeyId, null);
    try {
      await socket.sendMessage(
        jid,
        {
          poll: {
            name: payload.text,
            values: payload.options,
            selectableCount: payload.selectable_count ?? 1,
          },
        },
        { messageId: pollKeyId }
      );
      logSend("send_done", {
        ...base,
        key_id: pollKeyId,
        duration_ms: Date.now() - startedAt,
        status: "QUEUED",
        note: "sendMessage retornou; entrega só com ack",
      });
      return {
        key: { id: pollKeyId, remoteJid: jid, fromMe: true },
        status: "QUEUED",
        content: null,
      };
    } catch (error) {
      logSend("send_error", {
        ...base,
        duration_ms: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  // Mídia de cabeçalho primeiro: copy/carrossel sem mídia subida não sai.
  let headerMediaProto: proto.IMessage | undefined;
  let cardMediaProtos: proto.IMessage[] | undefined;
  if (payload.kind === "buttons" && payload.header_media) {
    headerMediaProto = await prepareHeaderMedia(socket, payload.header_media);
  }
  if (payload.kind === "carousel") {
    cardMediaProtos = [];
    for (const card of payload.cards) {
      cardMediaProtos.push(await prepareHeaderMedia(socket, card.header_media));
    }
  }

  const content = buildInteractiveContent(payload, headerMediaProto, cardMediaProtos);
  const msg = generateWAMessageFromContent(jid, content, {
    userJid: socket.user?.id,
  });

  if (!msg.message || !msg.key.id) {
    throw new Error("Falha ao gerar mensagem interativa");
  }

  const additionalNodes = interactiveAdditionalNodes(jid, payload);
  const nodeSummary = additionalNodes.map((n: any) => ({
    tag: n.tag,
    attrs: n.attrs,
    child:
      n.content?.[0]?.content?.[0]?.attrs?.name ??
      n.content?.[0]?.tag ??
      undefined,
  }));

  logSend("relay_start", { ...base, key_id: msg.key.id, nodes: nodeSummary });
  await opts?.onQueued?.(msg.key.id, content);
  try {
    await socket.relayMessage(jid, msg.message, {
      messageId: msg.key.id,
      additionalNodes: additionalNodes,
    });
  } catch (error) {
    logSend("relay_error", {
      ...base,
      key_id: msg.key.id,
      duration_ms: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  logSend("relay_done", {
    ...base,
    key_id: msg.key.id,
    duration_ms: Date.now() - startedAt,
    status: "QUEUED",
    note: "stanza escrita no socket; sem ack do servidor ainda",
  });

  return {
    key: { id: msg.key.id, remoteJid: jid, fromMe: true },
    status: "QUEUED",
    content,
  };
}
