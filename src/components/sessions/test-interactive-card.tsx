"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

type ButtonType = "reply" | "url" | "copy" | "call";
type ButtonDraft = { type: ButtonType; title: string; value: string };

const TYPE_LABELS: Record<ButtonType, string> = {
  reply: "Resposta",
  url: "Abre link",
  copy: "Copia Pix/código",
  call: "Ligar",
};

const VALUE_PLACEHOLDERS: Record<Exclude<ButtonType, "reply">, string> = {
  url: "https://exemplo.com/pagina",
  copy: "Cole aqui o Pix copia e cola (ou qualquer código)",
  call: "5548999999999 (DDI + DDD + número)",
};

const slugify = (title: string, index: number) => {
  const slug = title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `${slug}-${index + 1}` : `botao-${index + 1}`;
};

export default function TestInteractiveCard({ sessionId }: { sessionId: string }) {
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [footer, setFooter] = useState("");
  const [mode, setMode] = useState<"buttons" | "list" | "poll">("buttons");
  const [buttons, setButtons] = useState<ButtonDraft[]>([{ type: "reply", title: "", value: "" }]);
  const [lines, setLines] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const updateButton = (index: number, patch: Partial<ButtonDraft>) =>
    setButtons((prev) => prev.map((b, i) => (i === index ? { ...b, ...patch } : b)));

  const parseLines = (raw: string): Array<{ id?: string; title: string }> =>
    raw
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line, index) => {
        if (mode === "poll") return { title: line };
        const [rawId, rawTitle] = line.includes("|") ? line.split("|") : [undefined, line];
        const title = (rawTitle ?? "").trim() || line;
        const id = (rawId ?? "").trim();
        return { id: id || slugify(title, index), title };
      });

  const buildPayload = () => {
    if (mode === "buttons") {
      return {
        to: to.trim(),
        text,
        footer: footer || undefined,
        buttons: buttons.map((b, index) => ({
          id: slugify(b.title, index),
          title: b.title.trim(),
          type: b.type,
          ...(b.type === "url" ? { url: b.value.trim() } : {}),
          ...(b.type === "copy" ? { copy_code: b.value.trim() } : {}),
          ...(b.type === "call" ? { phone: b.value.replace(/\D/g, "") } : {}),
        })),
      };
    }
    const parsed = parseLines(lines);
    if (mode === "list") {
      return {
        to: to.trim(),
        text,
        footer: footer || undefined,
        list: {
          button_text: "Ver opções",
          sections: [{ rows: parsed.map((p) => ({ id: p.id!, title: p.title })) }],
        },
      };
    }
    return { to: to.trim(), text, poll: { options: parsed.map((p) => p.title) } };
  };

  const buttonsValid =
    buttons.length >= 1 &&
    buttons.every(
      (b) =>
        b.title.trim() !== "" &&
        (b.type === "reply" ||
          (b.type === "url" && /^https:\/\//.test(b.value.trim())) ||
          (b.type === "copy" && b.value.trim() !== "") ||
          (b.type === "call" && /^\d{8,15}$/.test(b.value.replace(/\D/g, ""))))
    );

  const canSend =
    !sending &&
    to.trim() !== "" &&
    text.trim() !== "" &&
    (mode === "buttons" ? buttonsValid : lines.trim() !== "");

  const handleSend = async () => {
    setSending(true);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/test-interactive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json();
      if (res.ok) toast.success("Mensagem interativa enviada (aceita pelo canal)");
      else toast.error(data?.message || "Falha no envio");
      setResult(JSON.stringify(data, null, 2));
    } catch {
      toast.error("Erro de rede");
    } finally {
      setSending(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Testar botões interativos</CardTitle>
        <CardDescription>
          Resposta, link, copiar Pix/código e ligar — misture até 3 botões por mensagem
          (limite do WhatsApp).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <Button variant={mode === "buttons" ? "default" : "outline"} onClick={() => setMode("buttons")}>
            Botões
          </Button>
          <Button variant={mode === "list" ? "default" : "outline"} onClick={() => setMode("list")}>
            Lista
          </Button>
          <Button variant={mode === "poll" ? "default" : "outline"} onClick={() => setMode("poll")}>
            Enquete
          </Button>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium">Número (DDI)</label>
          <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="5548999999999" />
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium">Texto da mensagem</label>
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Mensagem de teste" />
        </div>

        {mode !== "poll" && (
          <div className="space-y-2">
            <label className="text-sm font-medium">Rodapé (opcional)</label>
            <Input value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="Texto de rodapé" />
          </div>
        )}

        {mode === "buttons" ? (
          <div className="space-y-3">
            {buttons.map((button, index) => (
              <div key={index} className="space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label={`Tipo do botão ${index + 1}`}
                    className="h-10 rounded-md border bg-background px-2 text-sm"
                    value={button.type}
                    onChange={(e) => updateButton(index, { type: e.target.value as ButtonType, value: "" })}
                  >
                    {(Object.keys(TYPE_LABELS) as ButtonType[]).map((type) => (
                      <option key={type} value={type}>
                        {TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                  <Input
                    className="min-w-[160px] flex-1"
                    value={button.title}
                    maxLength={20}
                    onChange={(e) => updateButton(index, { title: e.target.value })}
                    placeholder="Título do botão (até 20 caracteres)"
                  />
                  {buttons.length > 1 && (
                    <Button variant="outline" onClick={() => setButtons(buttons.filter((_, i) => i !== index))}>
                      Remover
                    </Button>
                  )}
                </div>
                {button.type === "copy" ? (
                  <textarea
                    className="min-h-[72px] w-full rounded-md border p-2 text-sm"
                    value={button.value}
                    onChange={(e) => updateButton(index, { value: e.target.value })}
                    placeholder={VALUE_PLACEHOLDERS.copy}
                  />
                ) : button.type !== "reply" ? (
                  <Input
                    value={button.value}
                    onChange={(e) => updateButton(index, { value: e.target.value })}
                    placeholder={VALUE_PLACEHOLDERS[button.type]}
                  />
                ) : null}
              </div>
            ))}
            {buttons.length < 3 && (
              <Button
                variant="outline"
                onClick={() => setButtons([...buttons, { type: "reply", title: "", value: "" }])}
              >
                Adicionar botão
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <label className="text-sm font-medium">
              {mode === "poll" ? "Opções da enquete" : "Opções (uma por linha)"}
            </label>
            <textarea
              className="min-h-[80px] w-full rounded-md border p-2 text-sm"
              value={lines}
              onChange={(e) => setLines(e.target.value)}
              placeholder={
                mode === "poll" ? "Uma opção por linha (apenas texto)" : "id|Título (ou apenas Título)"
              }
            />
          </div>
        )}

        <Button onClick={handleSend} disabled={!canSend} className="w-full">
          {sending ? "Enviando..." : "Enviar teste"}
        </Button>

        {result && (
          <pre className="max-h-40 overflow-auto rounded bg-muted p-2 text-xs">{result}</pre>
        )}

        <p className="text-xs text-muted-foreground">
          SENT = aceito pelo canal, não é confirmação de entrega/renderização no aparelho.
        </p>
      </CardContent>
    </Card>
  );
}
