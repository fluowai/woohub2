import { generateWAMessageFromContent, proto } from "@whiskeysockets/baileys";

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

export type InteractivePayload =
  | { kind: "buttons"; text: string; title?: string; footer?: string; buttons: InteractiveButton[] }
  | {
      kind: "list";
      text: string;
      title?: string;
      footer?: string;
      button_text: string;
      sections: { title?: string; rows: InteractiveListRow[] }[];
    }
  | { kind: "poll"; text: string; options: string[]; selectable_count?: number };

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
      if (!Array.isArray(p.buttons) || p.buttons.length < 1 || p.buttons.length > 3) {
        return "O array buttons deve conter entre 1 e 3 itens";
      }

      const ids = new Set<string>();
      for (const btn of p.buttons) {
        if (!btn.id || btn.id.length === 0 || btn.id.length > 64) {
          return "Cada button.id deve ter entre 1 e 64 caracteres";
        }
        if (ids.has(btn.id)) {
          return "IDs dos botões devem ser únicos";
        }
        ids.add(btn.id);

        if (!btn.title || btn.title.length === 0 || btn.title.length > 20) {
          return "Cada button.title deve ter entre 1 e 20 caracteres";
        }

        if (btn.type === "url") {
          if (!btn.url || !/^https:\/\//.test(btn.url)) {
            return "Tipo url exige campo url válido (https)";
          }
        } else if (btn.type === "copy") {
          if (!btn.copy_code || btn.copy_code.length > 1024) {
            return "Tipo copy exige campo copy_code de 1 a 1024 caracteres (Pix copia e cola cabe)";
          }
        } else if (btn.type === "call") {
          if (!btn.phone || !/^\d{8,15}$/.test(btn.phone.replace(/\D/g, ""))) {
            return "Tipo call exige campo phone com DDI, 8 a 15 dígitos";
          }
        }
      }
      // Contrato WhatsApp Business: CTA (url/copy/call) não mistura com
      // quick_reply e são no máximo 2 por mensagem. Misturar faz o cliente
      // descartar a mensagem em silêncio (SENT sem aparecer no aparelho).
      const ctaCount = p.buttons.filter((b) => b.type && b.type !== "reply").length;
      const replyCount = p.buttons.length - ctaCount;
      if (ctaCount > 2) {
        return "No máximo 2 botões de ação (link, copiar, ligar) por mensagem; envie o restante em outra mensagem";
      }
      if (ctaCount > 0 && replyCount > 0) {
        return "Botões de ação (link, copiar, ligar) não podem misturar com botões de resposta na mesma mensagem; envie em mensagens separadas";
      }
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

    default:
      return "Tipo de payload desconhecido";
  }

  return null;
}

/**
 * Constrói o array de botões para Native Flow.
 */
export function buildNativeFlowButtons(payload: InteractivePayload): { name: string; buttonParamsJson: string }[] {
  if (payload.kind === "list") {
    const sections = payload.sections.map((s) => {
      const sectionObj: Record<string, any> = {};
      if (s.title && s.title.length > 0) sectionObj.title = s.title;
      
      const rows = s.rows.map((r) => {
        const rowObj: Record<string, any> = { id: r.id, title: r.title };
        if (r.description && r.description.length > 0) rowObj.description = r.description;
        return rowObj;
      });
      
      sectionObj.rows = rows;
      return sectionObj;
    });

    const params = {
      title: payload.button_text,
      sections: sections,
    };

    return [{ name: "single_select", buttonParamsJson: JSON.stringify(params) }];
  }

  if (payload.kind === "buttons") {
    return payload.buttons.map((btn) => {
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
        // reply (padrão)
        name = "quick_reply";
        params = { display_text: btn.title, id: btn.id };
      }

      return { name, buttonParamsJson: JSON.stringify(params) };
    });
  }

  return [];
}

/**
 * Gera o conteúdo proto IMessage para botões/lista.
 *
 * Botões: interactiveMessage/nativeFlowMessage puro, sem viewOnceMessage
 * (o wrapper faz clientes atuais descartarem em silêncio: relay aceita,
 * SENT, mas nada aparece no aparelho).
 *
 * Lista: listMessage clássica (alternativa ao single_select do native
 * flow, que também sumia no Android). A lista clássica renderiza no
 * Android com o aviso de serviço seguro da Meta; o clique volta como
 * listResponseMessage.singleSelectReply.selectedRowId (já tratado no
 * webhook). O builder single_select segue em buildNativeFlowButtons
 * caso precise voltar.
 */
export function buildInteractiveContent(payload: InteractivePayload): proto.IMessage {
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

  const buttons = buildNativeFlowButtons(payload);

  const interactiveMessage: proto.Message.IInteractiveMessage = {
    body: { text: payload.text },
    nativeFlowMessage: { buttons, messageVersion: 1 },
  };
  if (payload.title) {
    interactiveMessage.header = { title: payload.title, hasMediaAttachment: false };
  }
  if (payload.footer) {
    interactiveMessage.footer = { text: payload.footer };
  }
  return { interactiveMessage };
}

/**
 * Retorna os nós adicionais necessários para o relay.
 *
 * Native flow (botões): o atributo name do nó native_flow deve ser o
 * nome do PRIMEIRO botão (quick_reply, cta_url, cta_copy, cta_call...).
 * "mixed" só vale sem botão ou botão desconhecido — mandar "mixed"
 * sempre fazia o Android descartar a mensagem em silêncio (SENT sem
 * aparecer). Nó bot (biz_bot=1) mantido no privado.
 *
 * Lista clássica (listMessage): biz hospedado Meta — actual_actors=2,
 * host_storage=2, privacy_mode_ts (unix em segundos) e
 * quality_control third_party. É esse nó que faz o cliente renderizar
 * a lista com o aviso de serviço seguro.
 */
export function interactiveAdditionalNodes(jid: string, payload?: InteractivePayload): any[] {
  const isGroup = jid.endsWith("@g.us");

  if (payload?.kind === "list") {
    return [
      {
        tag: "biz",
        attrs: {
          actual_actors: "2",
          host_storage: "2",
          privacy_mode_ts: String(Math.floor(Date.now() / 1000)),
        },
        content: [
          {
            tag: "quality_control",
            attrs: { source_type: "third_party" },
          },
        ],
      },
    ];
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
    baseNodes.push({
      tag: "bot",
      attrs: { biz_bot: "1" },
    });
  }

  return baseNodes;
}

/**
 * Envia a mensagem interativa via socket.
 */
export async function sendInteractive(
  socket: any, // Tipo any para flexibilidade com a implementação Baileys
  jid: string,
  payload: InteractivePayload
): Promise<{ key: { id: string; remoteJid: string; fromMe: boolean } }> {
  if (payload.kind === "poll") {
    const result = await socket.sendMessage(jid, {
      poll: {
        name: payload.text,
        values: payload.options,
        selectableCount: payload.selectable_count ?? 1,
      },
    });

    return {
      key: {
        id: result.key.id,
        remoteJid: jid,
        fromMe: true,
      },
    };
  }

  // Botões ou Lista
  const content = buildInteractiveContent(payload);
  const msg = generateWAMessageFromContent(jid, content, {
    userJid: socket.user?.id,
  });

  if (!msg.message || !msg.key.id) {
    throw new Error("Falha ao gerar mensagem interativa");
  }

  const additionalNodes = interactiveAdditionalNodes(jid, payload);

  await socket.relayMessage(jid, msg.message, {
    messageId: msg.key.id,
    additionalNodes: additionalNodes,
  });

  return {
    key: {
      id: msg.key.id,
      remoteJid: jid,
      fromMe: true,
    },
  };
}