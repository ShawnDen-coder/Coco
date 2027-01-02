// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { vaultStatusMock, exportSnapshotMock } = vi.hoisted(() => ({
  vaultStatusMock: vi.fn(),
  exportSnapshotMock: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({
  orpc: {
    vault: {
      status: vaultStatusMock,
      exportSnapshot: exportSnapshotMock,
    },
  },
}));

import { VaultSection } from "../renderer/settings/VaultSection";

const originalDesktop = window.cocoDesktop;

beforeEach(() => {
  vi.clearAllMocks();
  vaultStatusMock.mockResolvedValue({
    dataDir: "C:\\Users\\demo\\.coco",
    hasSecrets: false,
    missingFolders: [],
    missingCliDeps: [],
  });
  window.cocoDesktop = {
    getVaultInfo: vi.fn().mockResolvedValue({
      currentPath: "C:\\Users\\demo\\.coco",
      recentPaths: ["C:\\Users\\demo\\.coco", "D:\\backup\\work-vault"],
      isEnvOverride: false,
    }),
    openVaultInExplorer: vi.fn().mockResolvedValue({ ok: true }),
    switchVault: vi.fn().mockResolvedValue({ ok: true, path: "D:\\new-vault" }),
    selectRecentVault: vi.fn().mockResolvedValue({ ok: true, path: "D:\\backup\\work-vault" }),
    pickExportDirectory: vi.fn().mockResolvedValue("D:\\exports"),
  } as unknown as typeof window.cocoDesktop;
});

afterEach(() => {
  cleanup();
  window.cocoDesktop = originalDesktop;
});

describe("VaultSection", () => {
  it("renders current vault, recent pills excluding current path, and switches recent vault", async () => {
    render(createElement(VaultSection));

    await waitFor(() => {
      expect(screen.getByText("C:\\Users\\demo\\.coco")).toBeTruthy();
    });
    const recentBtn = screen.getByRole("button", { name: "work-vault" });
    fireEvent.click(recentBtn);

    await waitFor(() => {
      expect(window.cocoDesktop.selectRecentVault).toHaveBeenCalledWith("D:\\backup\\work-vault");
    });
    expect(screen.queryByRole("button", { name: ".coco" })).toBeNull();
  });

  it("shows DATA_DIR badge and disables switch/create controls when env-overridden", async () => {
    window.cocoDesktop.getVaultInfo = vi.fn().mockResolvedValue({
      currentPath: "D:\\env-vault",
      recentPaths: ["D:\\env-vault", "C:\\Users\\demo\\.coco"],
      isEnvOverride: true,
    });
    render(createElement(VaultSection));

    await waitFor(() => {
      expect(screen.getByText("DATA_DIR")).toBeTruthy();
    });
    expect((screen.getByRole("button", { name: "切换…" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "新建" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("最近：")).toBeNull();
  });

  it("surfaces missing folders and CLI dependencies and navigates to extensions", async () => {
    const onOpenExtensions = vi.fn();
    vaultStatusMock.mockResolvedValue({
      dataDir: "C:\\Users\\demo\\.coco",
      hasSecrets: true,
      missingFolders: [{ folderId: "f1", name: "OldRepo", path: "Z:\\missing" }],
      missingCliDeps: [
        {
          pluginName: "studio.shotgrid",
          pluginTitle: "ShotGrid",
          dependencyId: "shotgrid-cli",
          packageName: "shotgrid-cli",
          installed: false,
        },
      ],
    });
    render(createElement(VaultSection, { onOpenExtensions }));

    await waitFor(() => {
      expect(screen.getByText("本机环境待核对")).toBeTruthy();
    });
    expect(screen.getByText(/OldRepo/)).toBeTruthy();
    expect(screen.getByText(/shotgrid-cli/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "前往扩展安装" }));
    expect(onOpenExtensions).toHaveBeenCalledTimes(1);
  });

  it("shows status feedback on successful export and alert feedback on errors", async () => {
    exportSnapshotMock.mockResolvedValueOnce({
      snapshotDir: "D:\\exports\\coco-vault-backup-20270102",
    });
    window.cocoDesktop.openVaultInExplorer = vi
      .fn()
      .mockResolvedValue({ ok: false, message: "目录不存在" });

    render(createElement(VaultSection));
    await waitFor(() => {
      expect(screen.getByText("C:\\Users\\demo\\.coco")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "导出快照…" }));
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("coco-vault-backup-20270102");
    });

    fireEvent.click(screen.getByRole("button", { name: "打开" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("目录不存在");
    });
  });
});
