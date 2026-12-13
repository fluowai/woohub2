import { describe, it, expect, vi } from "vitest";

// quota.ts importa prisma/logger; o teste é só do mapeamento de erro.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/logger", () => ({ logger: { info() {}, warn() {}, error() {}, debug() {}, success() {} } }));

process.env.DATABASE_URL ||= "postgresql://user:pass@localhost:5432/db";

const { quotaErrorResponse } = await import("@/lib/quota");
const { CommercialRuleError } = await import("@/lib/commercial");

describe("quotaErrorResponse", () => {
    it("mapeia CommercialRuleError para o status dele (não 500)", async () => {
        const res = quotaErrorResponse(
            new CommercialRuleError("subscription_required", "A empresa precisa de uma assinatura ou concessão administrativa ativa.", 403)
        );
        expect(res?.status).toBe(403);
        const body = await res!.json();
        expect(body.code).toBe("subscription_required");
    });

    it("reconhece erro comercial de outro bundle (duck-typing, instanceof falha)", async () => {
        // Simula a classe duplicada entre server custom e Next: mesmo shape,
        // outra identidade — era a causa do POST /api/sessions 500.
        const foreign = Object.assign(new Error("sem assinatura"), {
            name: "CommercialRuleError",
            code: "subscription_required",
            status: 403,
        });
        const res = quotaErrorResponse(foreign);
        expect(res?.status).toBe(403);
    });

    it("erro desconhecido retorna null (rota responde 500)", () => {
        expect(quotaErrorResponse(new Error("boom"))).toBeNull();
    });
});
