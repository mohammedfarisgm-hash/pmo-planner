import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

// Opening the app as http://127.0.0.1:3000 made the dev server block its own HMR socket, and the Next.js dev overlay
// showed "1 Issue". The dev origin has to be allowed.
describe("next.config", () => {
  it("allows 127.0.0.1 as a dev origin", () => {
    expect(nextConfig.allowedDevOrigins).toContain("127.0.0.1");
  });
});
