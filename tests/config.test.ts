import { describe, expect, it } from "vitest";
import { assertSafeBinding, isLoopbackHost, loadConfig } from "../src/config.js";

describe("Ağ bağlama güvenliği", () => {
  it("varsayılan olarak loopback adresine bağlanır", () => {
    const config = loadConfig({});
    expect(config.host).toBe("127.0.0.1");
    expect(isLoopbackHost(config.host)).toBe(true);
    expect(() => assertSafeBinding(config)).not.toThrow();
  });

  it("varsayılan kimlik bilgileriyle dış adrese bağlanmayı reddeder", () => {
    const config = loadConfig({ HOST: "0.0.0.0" });
    expect(config.usingDefaultToken).toBe(true);
    expect(config.usingDefaultPassword).toBe(true);
    expect(() => assertSafeBinding(config)).toThrow(/Güvenlik/);
  });

  it("sadece varsayılan şifre varsa dış adrese bağlanmayı reddeder", () => {
    const config = loadConfig({
      HOST: "192.168.1.10",
      APP_TOKEN: "uzun-rastgele-token-degeri",
    });
    expect(() => assertSafeBinding(config)).toThrow(/APP_PASSWORD/);
  });

  it("özel kimlik bilgileriyle dış adrese bağlanmaya izin verir", () => {
    const config = loadConfig({
      HOST: "0.0.0.0",
      APP_TOKEN: "uzun-rastgele-token-degeri",
      APP_PASSWORD: "uzun-rastgele-sifre-degeri",
    });
    expect(config.usingDefaultToken).toBe(false);
    expect(config.usingDefaultPassword).toBe(false);
    expect(() => assertSafeBinding(config)).not.toThrow();
  });

  it("oturum süresi ayarlanabilir", () => {
    const config = loadConfig({ SESSION_TTL_DAYS: "7" });
    expect(config.sessionTtlDays).toBe(7);
  });
});
