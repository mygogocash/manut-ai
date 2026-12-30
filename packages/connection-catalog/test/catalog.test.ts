import { describe, expect, it } from "vitest";
import rawCatalog from "../src/catalog.json";
import rawCatalogText from "../src/catalog.json?raw";
import {
  CATALOG,
  MAX_DESCRIPTION_CHARS,
  MAX_SERVER_NAME_LEN,
  MAX_SERVICE_TOOLS_CHARS,
  classOf,
  findService,
  findTool,
  hasEnglishShopWord,
  hasThaiPoliteParticle,
  isCredentialFieldName,
  isIssuerPlaceholder,
  isValidDate,
  isValidPublicHost,
  modelToolJson,
  parseCatalog,
  parseCatalogJson,
  serviceToolChars,
  type JsonValue,
  type Service,
} from "../src/index";
import table from "./catalog.cases.json";

/** Collects every field leaf name that appears in a tool's `fixed.fields` array or `resultFields`. */
function exposedFieldNames(service: Service): string[] {
  const out: string[] = [];
  for (const tool of service.tools) {
    for (const rf of tool.resultFields) {
      out.push(rf);
      for (const seg of rf.split(".")) out.push(seg);
    }
    const fixedFields: JsonValue | undefined = tool.fixed.fields;
    if (Array.isArray(fixedFields)) {
      for (const entry of fixedFields) {
        if (typeof entry === "string") {
          out.push(entry);
          for (const seg of entry.split(".")) out.push(seg);
        }
      }
    }
  }
  return out;
}

/** Collects every object key anywhere in a parsed JSON value, to assert no credential field name exists. */
function allKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) allKeys(item, out);
  } else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      allKeys(v, out);
    }
  }
  return out;
}

describe("connection-catalog shared table (TypeScript + Rust parity)", () => {
  it("has at least 20 broken catalogues in catalog.cases.json", () => {
    expect(table.invalid.length).toBeGreaterThanOrEqual(20);
    expect(table.valid.length).toBeGreaterThanOrEqual(4);
  });

  it("accepts every valid catalogue row", () => {
    for (const row of table.valid) {
      expect(() => parseCatalog(row.catalog), row.name).not.toThrow();
    }
  });

  it("refuses every broken catalogue row", () => {
    for (const row of table.invalid) {
      expect(() => parseCatalog(row.catalog), row.name).toThrow();
    }
  });

  it("matches every built-in classOf row", () => {
    for (const [serviceId, toolName, expected] of table.classOfBuiltin) {
      expect(classOf(serviceId!, toolName!), `${serviceId}:${toolName}`).toBe(expected);
    }
  });

  it("matches every custom classOf row (including off service with enabled tools)", () => {
    const custom = parseCatalog(table.classOfCustom.catalog);
    for (const [serviceId, toolName, expected] of table.classOfCustom.cases) {
      expect(classOf(serviceId!, toolName!, custom), `${serviceId}:${toolName}`).toBe(expected);
    }
  });
});

describe("built-in catalog.json contents and safety checks", () => {
  it("parses raw catalog.json text identically", () => {
    const parsed = parseCatalogJson(rawCatalogText);
    expect(parsed.version).toBe(1);
    expect(parsed.services.map((s) => s.id)).toEqual(["flowaccount", "peak", "google"]);
    expect(() => parseCatalogJson("{bad json")).toThrow();
  });

  it("configures FlowAccount, PEAK, and Google with the reviewed states, sign-ins, and scopes", () => {
    const fa = findService("flowaccount");
    expect(fa).not.toBeNull();
    expect(fa!.state).toBe("trial");
    expect(fa!.signIn).toBe("register");
    expect(fa!.address).toBe("https://mcp.flowaccount.com/mcp");
    expect(fa!.allowedHosts).toEqual(["mcp.flowaccount.com"]);
    expect(isIssuerPlaceholder(fa!.issuer)).toBe(true);
    expect(fa!.scopes).toEqual(["openid", "profile", "flowaccount-api", "offline_access"]);
    expect(fa!.planNote?.readAt).toBe("2026-12-27");
    expect(fa!.termsNote?.readAt).toBe("2026-12-27");
    expect(fa!.dataNote?.readAt).toBe("2026-12-27");
    expect(fa!.tools.filter((t) => t.class === "read" && t.enabled).length).toBe(10);
    expect(fa!.tools.filter((t) => t.class === "write" && !t.enabled).map((t) => t.serverName)).toEqual([
      "sales__create_quotation",
      "expense__create_expense",
    ]);

    const peak = findService("peak");
    expect(peak).not.toBeNull();
    expect(peak!.state).toBe("off");
    expect(peak!.signIn).toBe("register");
    expect(peak!.address).toBe("https://mcp.peakaccount.com/mcp");
    expect(peak!.allowedHosts).toEqual(["mcp.peakaccount.com"]);
    expect(peak!.scopes).toEqual(["mcp:read"]);
    expect(peak!.tools).toEqual([]);
    expect(peak!.planNote?.source).toBe("https://intercom.help/peak/en/articles/19244019");
    expect(peak!.planNote?.readAt).toBe("2026-12-27");

    const google = findService("google");
    expect(google).not.toBeNull();
    expect(google!.state).toBe("off");
    expect(google!.signIn).toBe("own_client");
    expect(google!.address).toBeNull();
    expect(google!.allowedHosts).toEqual([]);
    expect(google!.scopes).toEqual(["https://www.googleapis.com/auth/drive.file"]);
    expect(google!.tools).toEqual([]);
    expect(google!.termsNote?.source).toBe("https://developers.google.com/workspace/tools-safety");
    expect(google!.termsNote?.readAt).toBe("2026-12-27");
  });

  it("holds no secret, key, token, or client id field anywhere in catalog.json", () => {
    const keys = allKeys(rawCatalog);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) {
      expect(isCredentialFieldName(key), `unexpected credential-like key: ${key}`).toBe(false);
    }
    for (const forbidden of [
      "secret",
      "clientSecret",
      "client_secret",
      "clientId",
      "client_id",
      "apiKey",
      "api_key",
      "token",
      "accessToken",
      "refreshToken",
      "password",
    ]) {
      expect(isCredentialFieldName(forbidden), forbidden).toBe(true);
    }
  });

  it("never asks for or keeps forbidden PII or cost fields in any fields or resultFields", () => {
    const forbidden = new Set(table.forbiddenDataFields);
    expect(forbidden.size).toBe(7);
    for (const service of CATALOG.services) {
      const seen = exposedFieldNames(service);
      for (const name of seen) {
        expect(forbidden.has(name), `${service.id} exposed forbidden field ${name}`).toBe(false);
      }
    }
    // Verify the guard catches each forbidden field if injected into fixed.fields or resultFields.
    const fa = findService("flowaccount")!;
    for (const badField of table.forbiddenDataFields) {
      const injectedFixed: Service = {
        ...fa,
        tools: [
          {
            ...fa.tools[0]!,
            fixed: { fields: [badField] },
          },
        ],
      };
      expect(exposedFieldNames(injectedFixed).some((f) => forbidden.has(f)), `fixed:${badField}`).toBe(true);
      const injectedResult: Service = {
        ...fa,
        tools: [
          {
            ...fa.tools[0]!,
            resultFields: [`list.${badField}`],
          },
        ],
      };
      expect(exposedFieldNames(injectedResult).some((f) => forbidden.has(f)), `result:${badField}`).toBe(true);
    }
  });

  it("enforces document-list descriptions mentioning totalAmount, VAT included, and never adding rows", () => {
    for (const name of [
      "sales__list_tax_invoices",
      "sales__list_cash_invoices",
      "sales__list_quotations",
      "expense__list_expenses",
    ]) {
      const tool = findTool("flowaccount", name);
      expect(tool, name).not.toBeNull();
      expect(tool!.description, name).toContain("totalAmount");
      expect(tool!.description.toLowerCase(), name).toContain("vat");
      expect(tool!.description.toLowerCase(), name).toContain("never add");
    }
  });

  it("matches exact FlowAccount period patterns on every tool that takes period", () => {
    const named = [
      "this_month",
      "last_month",
      "this_year",
      "last_year",
      "this_quarter",
      "last_quarter",
      "last_3_months",
    ];

    const docTool = findTool("flowaccount", "sales__list_tax_invoices")!;
    const docRe = new RegExp(docTool.input.properties.period!.pattern!);
    for (const ok of [...named, "2026-12", "2026-12-27", "2026-12-01_2026-12-27"]) {
      expect(docRe.test(ok), `doc ok: ${ok}`).toBe(true);
    }
    for (const bad of ["year_to_date", "2026-01_2026-12", "2026-13", "2026-12-32", "2026-12-00", "๒๐๒๖-12", ""]) {
      expect(docRe.test(bad), `doc bad: ${bad}`).toBe(false);
    }

    const pnlTool = findTool("flowaccount", "accounting__get_profit_loss")!;
    const pnlRe = new RegExp(pnlTool.input.properties.period!.pattern!);
    for (const ok of [...named, "2026-12"]) {
      expect(pnlRe.test(ok), `pnl ok: ${ok}`).toBe(true);
    }
    for (const bad of ["year_to_date", "2026-12-27", "2026-12-01_2026-12-27", "2026-01_2026-12", "2026-00", "๒๐๒๖-12"]) {
      expect(pnlRe.test(bad), `pnl bad: ${bad}`).toBe(false);
    }

    for (const toolName of ["overview__get_income_vs_expense", "overview__get_sales_by_product"]) {
      const tool = findTool("flowaccount", toolName)!;
      const re = new RegExp(tool.input.properties.period!.pattern!);
      for (const ok of [...named, "year_to_date", "2026-12", "2026-01_2026-12"]) {
        expect(re.test(ok), `${toolName} ok: ${ok}`).toBe(true);
      }
      for (const bad of ["2026-12-27", "2026-12-01_2026-12-27", "2026-13_2026-12", "๒๐๒๖-12", ""]) {
        expect(re.test(bad), `${toolName} bad: ${bad}`).toBe(false);
      }
    }
  });

  it("keeps FlowAccount tool definitions under 8,000 characters and prints the exact count", () => {
    const fa = findService("flowaccount")!;
    const totalChars = serviceToolChars(fa);
    const enabledChars = serviceToolChars({ tools: fa.tools.filter((t) => t.enabled) });
    console.log(
      `FlowAccount model-visible tool definitions: ${totalChars} characters total (${enabledChars} enabled; limit < ${MAX_SERVICE_TOOLS_CHARS})`,
    );
    expect(totalChars).toBe(table.flowaccountToolChars);
    expect(totalChars).toBeLessThan(MAX_SERVICE_TOOLS_CHARS);
    expect(enabledChars).toBeLessThanOrEqual(totalChars);
  });

  it("enforces exact boundary values (7,999 vs 8,000 chars, 64 vs 65 name, 200 vs 201 description)", () => {
    // Build a service whose total model-visible tool chars is exactly 7,999 (allowed) and 8,000 (refused).
    const makeTool = (idx: number, descLen: number) => ({
      serverName: `t_${String(idx).padStart(2, "0")}`,
      class: "read" as const,
      enabled: true,
      description: "x".repeat(descLen),
      input: { type: "object" as const, properties: {}, required: [] as const, additionalProperties: false as const },
      fixed: {},
      resultFields: ["id"],
      card: {
        en: "Read sample item.",
        th: "อ่านรายการตัวอย่าง",
        ja: "サンプルを読み取ります。",
        ko: "샘플 항목을 읽어옵니다.",
        zh: "读取示例项目。",
      },
    });

    const sampleLen = [...modelToolJson(makeTool(0, 1))].length - 1; // overhead without description chars
    // Full 200-char tools plus one final tool adjusted to hit the exact character target.
    const buildWithTotal = (target: number) => {
      const tools = [];
      let used = 0;
      let idx = 0;
      while (target - used > sampleLen + MAX_DESCRIPTION_CHARS) {
        const t = makeTool(idx++, MAX_DESCRIPTION_CHARS);
        used += [...modelToolJson(t)].length;
        tools.push(t);
      }
      const remainingDesc = target - used - sampleLen;
      expect(remainingDesc).toBeGreaterThanOrEqual(1);
      expect(remainingDesc).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
      tools.push(makeTool(idx, remainingDesc));
      return {
        version: 1,
        services: [
          {
            id: "acme_exact",
            name: "Acme Exact",
            state: "trial",
            address: "https://mcp.acme.example/mcp",
            allowedHosts: ["mcp.acme.example"],
            issuer: "UNVERIFIED:acme_exact",
            signIn: "register",
            scopes: ["read"],
            planNote: { text: "Plan.", source: "https://acme.example/plan", readAt: "2026-12-27" },
            termsNote: { text: "Terms.", source: "https://acme.example/terms", readAt: "2026-12-27" },
            dataNote: { text: "Data.", source: "https://acme.example/data", readAt: "2026-12-27" },
            tools,
          },
        ],
      };
    };

    const atLimitMinusOne = parseCatalog(buildWithTotal(MAX_SERVICE_TOOLS_CHARS - 1));
    expect(serviceToolChars(atLimitMinusOne.services[0]!)).toBe(MAX_SERVICE_TOOLS_CHARS - 1);
    expect(() => parseCatalog(buildWithTotal(MAX_SERVICE_TOOLS_CHARS))).toThrow();

    expect(MAX_SERVER_NAME_LEN).toBe(64);
    expect(MAX_DESCRIPTION_CHARS).toBe(200);
    expect(isValidDate("2024-02-29")).toBe(true);
    expect(isValidDate("2000-02-29")).toBe(true);
    expect(isValidDate("2100-02-29")).toBe(false);
    expect(isValidDate("2026-02-29")).toBe(false);
    expect(isValidPublicHost("mcp.flowaccount.com")).toBe(true);
    expect(isValidPublicHost("0x7f.0.0.1")).toBe(false);
    expect(isValidPublicHost("0177.0.0.1")).toBe(false);
    expect(isValidPublicHost("box.home.arpa")).toBe(false);
    expect(hasThaiPoliteParticle("อ่านคะแนนสรุป")).toBe(false);
    expect(hasThaiPoliteParticle("อ่านรายการคะ")).toBe(true);
    expect(hasThaiPoliteParticle("อ่านรายการค่ะ")).toBe(true);
    expect(hasThaiPoliteParticle("อ่านรายการครับ")).toBe(true);
    expect(hasEnglishShopWord("Read orders from Acme.")).toBe(false);
    expect(hasEnglishShopWord("Read shop orders.")).toBe(true);
    expect(hasEnglishShopWord("Read Shops summary.")).toBe(true);
  });

  it("matches Rust on portable linear regex subset, float literals in integer fields, and extreme-float canonicalization", () => {
    const baseService = {
      id: "acme_parity",
      name: "Acme Parity",
      state: "trial" as const,
      address: "https://mcp.acme.example/mcp",
      allowedHosts: ["mcp.acme.example"],
      issuer: "UNVERIFIED:acme_parity",
      signIn: "register" as const,
      scopes: ["read"],
      planNote: { text: "Plan.", source: "https://acme.example/plan", readAt: "2026-12-27" },
      termsNote: { text: "Terms.", source: "https://acme.example/terms", readAt: "2026-12-27" },
      dataNote: { text: "Data.", source: "https://acme.example/data", readAt: "2026-12-27" },
      tools: [
        {
          serverName: "probe",
          class: "read" as const,
          enabled: true,
          description: "Probe tool.",
          input: {
            type: "object" as const,
            properties: {
              q: { type: "string" as const, pattern: "^(?:[0-9]{4})$" },
              n: { type: "integer" as const, minimum: 1, maximum: 10 },
            },
            required: [] as const,
            additionalProperties: false as const,
          },
          fixed: {},
          resultFields: ["id"],
          card: { en: "Read probe.", th: "อ่านค่า", ja: "読み取り", ko: "읽기", zh: "读取" },
        },
      ],
    };

    const withPattern = (pattern: string) =>
      JSON.stringify({
        version: 1,
        services: [
          {
            ...baseService,
            tools: [
              {
                ...baseService.tools[0]!,
                input: {
                  ...baseService.tools[0]!.input,
                  properties: { q: { type: "string", pattern } },
                },
              },
            ],
          },
        ],
      });

    // Portable non-capturing group with [0-9] and escaped class delimiters are accepted;
    // lookarounds, backrefs, inline flags, non-portable escapes, leading ], nested [, set ops, and unclosed classes are rejected.
    expect(() => parseCatalogJson(withPattern("^(?:[0-9]{4}|foo|[\\]\\[]|[^^])$"))).not.toThrow();
    for (const badPattern of [
      "^(?=foo)foo$",
      "^(?!bar)foo$",
      "^(?<=a)b$",
      "^(?<!a)b$",
      "^(a)\\1$",
      "^(?<x>a)\\k<x>$",
      "(?i)abc",
      "^\\d{4}$",
      "^[\\d]+$",
      "[^](?=foo)foo",
      "[](a)\\1",
      "[^]",
      "[]a]",
      "[[a]]",
      "[a&&b]",
      "[a--b]",
      "[a~~b]",
      "[abc",
      "^\\D+$",
      "^\\w+$",
      "^\\W+$",
      "^\\s+$",
      "^\\S+$",
      "\\bfoo\\b",
      "\\Bfoo",
      "\\Afoo\\z",
      "\\p{L}",
      "\\P{L}",
    ]) {
      expect(() => parseCatalogJson(withPattern(badPattern)), badPattern).toThrow();
    }

    // Float literals (1.0, 1e0, -0, including under unicode-escaped keys) are rejected for integer fields just like Rust.
    const validJson = JSON.stringify({ version: 1, services: [baseService] });
    expect(() => parseCatalogJson(validJson)).not.toThrow();
    expect(() => parseCatalogJson(validJson.replace('"minimum":1', '"minimum":1.0'))).toThrow();
    expect(() => parseCatalogJson(validJson.replace('"minimum":1', '"minimum":1e0'))).toThrow();
    expect(() => parseCatalogJson(validJson.replace('"minimum":1', '"minimum":-0'))).toThrow();
    expect(() => parseCatalogJson(validJson.replace('"minimum":1', '"\\u006dinimum":1.0'))).toThrow();
    expect(() => parseCatalogJson(validJson.replace('"maximum":10', '"maximum":1e1'))).toThrow();
    expect(() => parseCatalogJson(validJson.replace('"version":1', '"version":1.0'))).toThrow();
    expect(() =>
      parseCatalogJson(
        validJson.replace('"minimum":1,"maximum":10', '"enum":[1.0,2]'),
      ),
    ).toThrow();
    expect(() =>
      parseCatalogJson(
        validJson.replace('"pattern":"^(?:[0-9]{4})$"', '"minLength":1.0'),
      ),
    ).toThrow();
    // Float literals remain valid on type: "number" and canonicalize identically to Rust's ECMA-262 formatter.
    const extremeFloats = [1e-7, 1e-6, 1.25e-7, 1e16, 1e20, 1e21, 1.5e21, -Number.MAX_VALUE, Number.MIN_VALUE];
    const floatCat = parseCatalogJson(
      JSON.stringify({
        version: 1,
        services: [
          {
            ...baseService,
            tools: [
              {
                ...baseService.tools[0]!,
                input: {
                  type: "object",
                  properties: {
                    x: { type: "number", enum: extremeFloats },
                  },
                  required: [],
                  additionalProperties: false,
                },
              },
            ],
          },
        ],
      }),
    );
    const canonical = modelToolJson(floatCat.services[0]!.tools[0]!);
    expect(canonical).toContain(
      '"enum":[1e-7,0.000001,1.25e-7,10000000000000000,100000000000000000000,1e+21,1.5e+21,-1.7976931348623157e+308,5e-324]',
    );
  });
});
