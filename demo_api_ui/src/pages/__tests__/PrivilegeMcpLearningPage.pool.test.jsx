import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import PrivilegeMcpLearningPage from "../PrivilegeMcpLearningPage";

vi.mock("../../hooks/useDividerDrag", () => ({
  default: () => ({ size: 260, handleProps: {} }),
}));

// Gateway 2 (release agentless-mcpgw2) was uninstalled on 2026-12-05; the hosted gateways are a pool of three
// nodes. The guide must describe that pool, not the deleted gateway or the old tenant.
describe("PrivilegeMcpLearningPage gateway pool", () => {
  it("names the three nodes, the mesh cluster and the current tenant", () => {
    const { container } = render(
      <MemoryRouter>
        <PrivilegeMcpLearningPage />
      </MemoryRouter>,
    );
    const text = container.textContent;
    for (const node of ["mcpgw-ct-new1", "mcpgw-cm-pool1", "mcpgw-ct-pool2"]) expect(text).toContain(node);
    expect(text).toContain("ai-demo-cmuir");
    expect(text).toContain("5bfb4e12-8d71-4b81-8ef8-940b91728c05");
  });

  it("no longer describes the deleted gateway 2, its overlay or the old tenant", () => {
    const { container } = render(
      <MemoryRouter>
        <PrivilegeMcpLearningPage />
      </MemoryRouter>,
    );
    const text = container.textContent;
    expect(text).not.toMatch(/agentless-mcpgw2|gateway2-mesh|ai-demo-cmuir2|Gateway 2\b|two gateways|both gateways/i);
    expect(text).not.toContain("4cb38c18");
  });
});
