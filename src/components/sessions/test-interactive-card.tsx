"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

export default function TestInteractiveCard({ sessionId }: { sessionId: string }) {
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [footer, setFooter] = useState("");
  const [mode, setMode] = useState<"buttons" | "list" | "poll">("buttons");
  const [lines, setLines] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const parseLines = (raw: string): Array<{ id?: string; title: string }> => {
    return raw
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        if (mode === "poll") return { title: line };
        // Sem pipe, a linha inteira é o título e o id é gerado dele
        // (ex.: "Suporte" -> { id: "suporte", title: "Suporte" }).
        const [rawId, rawTitle] = line.includes("|") ? line.split("|") : [undefined, line];
        const t = (rawTitle ?? "").trim() || line;
        const i = (rawId ?? "").trim();
        const slug = t
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "");
        return { id: i || slug || t, title: t };
      });
  };

  const buildPayload = () => {
    const parsed = parseLines(lines);
    if (mode === "buttons") {
      return {
        to: to.trim(),
        text,
        footer: footer || undefined,
        buttons: parsed.map((p) => ({ id: p.id!, title: p.title })),
      };
    }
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
    return {
      to: to.trim(),
      text,
      poll: { options: parsed.map((p) => p.title) },
    };
  };

  const canSend = !sending && to !== "" && text !== "" && lines !== "";

  const handleSend = async () => {
    setSending(true);
    try {
      const payload = buildPayload();
      const res = await fetch(`/api/sessions/${sessionId}/test-interactive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success("Mensagem interativa enviada (aceita pelo canal)");
        setResult(JSON.stringify(data, null, 2));
      } else {
        toast.error(data?.message || "Falha no envio");
        setResult(JSON.stringify(data, null, 2));
      }
    } catch {
      toast.error("Erro de rede");
    } finally {
      setSending(false);
    }
  };

  const placeholder =
    mode === "poll"
      ? "Uma opção por linha (apenas texto)"
      : "id|Título (ou apenas Título para gerar id)";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Testar botões interativos</CardTitle>
        <CardDescription>Envia uma mensagem interativa via API para validar o formato.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <Button
            variant={mode === "buttons" ? "default" : "outline"}
            onClick={() => setMode("buttons")}
          >
            Botões
          </Button>
          <Button
            variant={mode === "list" ? "default" : "outline"}
            onClick={() => setMode("list")}
          >
            Lista
          </Button>
          <Button
            variant={mode === "poll" ? "default" : "outline"}
            onClick={() => setMode("poll")}
          >
            Enquete
          </Button>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium">Número (DDI)</label>
          <Input
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="5511999999999"
          />
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium">Texto da mensagem</label>
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Mensagem de teste"
          />
        </div>

        {mode !== "poll" && (
          <div className="space-y-2">
            <label className="text-sm font-medium">Rodapé (opcional)</label>
            <Input
              value={footer}
              onChange={(e) => setFooter(e.target.value)}
              placeholder="Texto de rodapé"
            />
          </div>
        )}

        <div className="space-y-2">
          <label className="text-sm font-medium">
            {mode === "poll" ? "Opções da enquete" : "Opções (uma por linha)"}
          </label>
          <textarea
            className="border rounded-md p-2 text-sm w-full min-h-[80px]"
            value={lines}
            onChange={(e) => setLines(e.target.value)}
            placeholder={placeholder}
          />
        </div>

        <Button onClick={handleSend} disabled={!canSend} className="w-full">
          {sending ? "Enviando..." : "Enviar teste"}
        </Button>

        {result && (
          <div className="space-y-1">
            <pre className="text-xs overflow-auto max-h-40 bg-muted p-2 rounded">
              {result}
            </pre>
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          SENT = aceito pelo canal, não é confirmação de entrega/renderização no aparelho.
        </p>
      </CardContent>
    </Card>
  );
}