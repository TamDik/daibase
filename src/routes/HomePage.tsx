import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Snackbar,
  Stack,
  TextField,
} from "@mui/material";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Group as PanelGroup, Panel, Separator as PanelResizeHandle } from "react-resizable-panels";

import {
  type CategoryGroupSummary,
  type ContentTree,
  type FavoriteContentSummary,
  type FileHistoryEntry,
  type HelpDocument,
  type HelpDocumentSummary,
  type InstalledPluginSummary,
  type ManagedFileContent,
  type NamespaceSummary,
  type OpenLocationResult,
  type PageContent,
  type PageHistorySnapshot,
  type SpecialPageSummary,
  createFolder,
  createNamespace,
  deleteFile,
  deleteFolder,
  deletePage,
  type DeletedContentSummary,
  installPluginFromFolder,
  listDeletedContent,
  listFavoriteContent,
  listFileHistory,
  listPageHistory,
  listPlugins,
  listNamespaces,
  openInitialLocation,
  openLocation,
  readPage,
  readPluginDocumentation,
  readDeletedFile,
  readDeletedPage,
  readPageHistorySnapshot,
  removePlugin,
  resolveMarkdownImage,
  resolveMarkdownLinkStatus,
  restoreDeletedContent,
  savePage,
  setFavoriteContent,
  setPluginEnabled,
  uploadFile,
  writeFileNote,
} from "../api/tauriCommands";
import { FileSurface, type FileMode } from "../components/FileSurface";
import { MainContentTop } from "../components/MainContentTop";
import { PageSidebar } from "../components/PageSidebar";
import {
  PageSurface,
  type PageMode,
  type PluginPageRef,
  type PluginPageSnapshot,
} from "../components/PageSurface";
import { PluginPanelHost } from "../components/PluginPanelHost";
import {
  CategoriesSpecialPage,
  CommandsSpecialPage,
  DeletedPagesSpecialPage,
  FavoritesSpecialPage,
  HelpSpecialPage,
  PagesSpecialPage,
  NamespacesSpecialPage,
  PluginsSpecialPage,
  ShortcutsSpecialPage,
  SpecialPagesIndex,
} from "../components/SpecialPages";
import { TerminalPanel } from "../components/TerminalPanel";
import { RightPanel } from "../components/RightPanel";
import { defaultPageLocation, namespacesLocation } from "../lib/location";
import { updateMarkdownCategories } from "../lib/pageCategories";
import { markdownContext } from "../lib/pluginHost";
import {
  defaultShortcutBindings,
  isEditableShortcutTarget,
  loadShortcutBindings,
  saveShortcutBindings,
  shortcutCommandForEvent,
  shortcutCommands,
  type ShortcutBindings,
} from "../lib/keyboardShortcuts";

const disablePanelResizeForTests = import.meta.env.MODE === "test";

type PageView = {
  kind: "page";
  namespace: NamespaceSummary;
  page: PageContent;
  isReadOnly?: boolean;
};

type NamespaceChangedEvent = {
  namespace_id: string;
  content_kind: "page" | "file" | "folder" | "file_note";
  operation: string;
  path?: string;
  file_id?: string;
  revision_id?: string;
};

type FileView = {
  kind: "file";
  namespace: NamespaceSummary;
  file: ManagedFileContent;
  isReadOnly?: boolean;
};

type SpecialView =
  | {
      kind: "namespaces";
      location: string;
    }
  | {
      kind: "help";
      location: string;
      documents: HelpDocumentSummary[];
      document: HelpDocument | null;
    }
  | {
      kind: "shortcuts";
      location: string;
    }
  | {
      kind: "commands";
      location: string;
    }
  | {
      kind: "specialPages";
      location: string;
      namespace: NamespaceSummary;
      pages: SpecialPageSummary[];
    }
  | {
      kind: "pages";
      location: string;
      namespace: NamespaceSummary;
      content: ContentTree;
    }
  | {
      kind: "deletedPages";
      location: string;
      namespace: NamespaceSummary;
      content: ContentTree;
      items: DeletedContentSummary[];
    }
  | {
      kind: "favorites";
      location: string;
      namespace: NamespaceSummary;
      content: ContentTree;
      items: FavoriteContentSummary[];
    }
  | {
      kind: "categories";
      location: string;
      namespace: NamespaceSummary;
      content: ContentTree;
      categories: CategoryGroupSummary[];
    }
  | {
      kind: "plugins";
      location: string;
      namespace: NamespaceSummary;
      content: ContentTree;
      plugins: InstalledPluginSummary[];
    };

type CreateDialogState = {
  kind: "folder" | "page";
  parentDirectory: string;
  name: string;
};

export function HomePage() {
  const [namespaces, setNamespaces] = useState<NamespaceSummary[]>([]);
  const [activeNamespace, setActiveNamespace] = useState<NamespaceSummary | null>(null);
  const [sidebarContent, setSidebarContent] = useState<ContentTree | null>(null);
  const [pageView, setPageView] = useState<PageView | null>(null);
  const [fileView, setFileView] = useState<FileView | null>(null);
  const [specialView, setSpecialView] = useState<SpecialView | null>({
    kind: "namespaces",
    location: namespacesLocation,
  });
  const [draft, setDraft] = useState("");
  const [currentLocation, setCurrentLocation] = useState(namespacesLocation);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [namespaceName, setNamespaceName] = useState("");
  const [rootPath, setRootPath] = useState("");
  const [pageMode, setPageMode] = useState<PageMode>("view");
  const [fileMode, setFileMode] = useState<FileMode>("detail");
  const [fileNoteDraft, setFileNoteDraft] = useState("");
  const [plugins, setPlugins] = useState<InstalledPluginSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [isFileUploading, setIsFileUploading] = useState(false);
  const [isFileNoteSaving, setIsFileNoteSaving] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<FileHistoryEntry[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [selectedHistoryRevisionId, setSelectedHistoryRevisionId] = useState<string | null>(null);
  const [selectedHistorySnapshot, setSelectedHistorySnapshot] =
    useState<PageHistorySnapshot | null>(null);
  const [selectedHistoryError, setSelectedHistoryError] = useState<string | null>(null);
  const [isSelectedHistoryLoading, setIsSelectedHistoryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [createDialog, setCreateDialog] = useState<CreateDialogState | null>(null);
  const [isTerminalOpen, setIsTerminalOpen] = useState(false);
  const [isAgentPanelOpen, setIsAgentPanelOpen] = useState(false);
  const [shortcutBindings, setShortcutBindings] = useState<ShortcutBindings>(() =>
    loadShortcutBindings(),
  );
  const [globalSearchRequestId, setGlobalSearchRequestId] = useState(0);
  const [pageSearchRequestId, setPageSearchRequestId] = useState(0);
  const pluginPanel = useMemo(() => {
    for (const plugin of plugins) {
      if (!plugin.enabled || plugin.load_error) continue;
      const contribution = plugin.manifest.contributions.find(
        (candidate) => candidate.kind === "panelView",
      );
      if (contribution?.kind === "panelView") return { plugin, contribution };
    }
    return null;
  }, [plugins]);
  const pageViewRef = useRef<PageView | null>(null);
  const draftRef = useRef("");
  const isSavingRef = useRef(false);

  const page = pageView?.page ?? null;
  const isDirty = page !== null && page.content !== draft;
  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex >= 0 && historyIndex < history.length - 1;

  useEffect(() => {
    pageViewRef.current = pageView;
  }, [pageView]);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    isSavingRef.current = isSaving;
  }, [isSaving]);

  const applyOpenedLocation = useCallback((opened: OpenLocationResult) => {
    const nextLocation = opened.location;

    if (opened.kind === "specialNamespaces") {
      setNamespaces(opened.namespaces);
      setActiveNamespace(null);
      setSidebarContent(null);
      setPageView(null);
      setFileView(null);
      setSpecialView({ kind: "namespaces", location: opened.location });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "specialHelp") {
      setPageView(null);
      setFileView(null);
      setSpecialView({
        kind: "help",
        location: opened.location,
        documents: opened.documents,
        document: opened.document,
      });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "specialShortcuts") {
      setPageView(null);
      setFileView(null);
      setSpecialView({ kind: "shortcuts", location: opened.location });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "specialCommands") {
      setPageView(null);
      setFileView(null);
      setSpecialView({ kind: "commands", location: opened.location });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "specialPages") {
      setActiveNamespace(opened.namespace);
      setSidebarContent(opened.content);
      setPageView(null);
      setFileView(null);
      setSpecialView({
        kind: "specialPages",
        location: opened.location,
        namespace: opened.namespace,
        pages: opened.pages,
      });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "specialPagesList") {
      setActiveNamespace(opened.namespace);
      setSidebarContent(opened.content);
      setPageView(null);
      setFileView(null);
      setSpecialView({
        kind: "pages",
        location: opened.location,
        namespace: opened.namespace,
        content: opened.content,
      });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "specialDeletedPages") {
      setActiveNamespace(opened.namespace);
      setSidebarContent(opened.content);
      setPageView(null);
      setFileView(null);
      setSpecialView({
        kind: "deletedPages",
        location: opened.location,
        namespace: opened.namespace,
        content: opened.content,
        items: opened.items,
      });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "specialFavorites") {
      setActiveNamespace(opened.namespace);
      setSidebarContent(opened.content);
      setPageView(null);
      setFileView(null);
      setSpecialView({
        kind: "favorites",
        location: opened.location,
        namespace: opened.namespace,
        content: opened.content,
        items: opened.items,
      });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "specialCategories") {
      setActiveNamespace(opened.namespace);
      setSidebarContent(opened.content);
      setPageView(null);
      setFileView(null);
      setSpecialView({
        kind: "categories",
        location: opened.location,
        namespace: opened.namespace,
        content: opened.content,
        categories: opened.categories,
      });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "specialPlugins") {
      setPlugins(opened.plugins);
      setActiveNamespace(opened.namespace);
      setSidebarContent(opened.content);
      setPageView(null);
      setFileView(null);
      setSpecialView({
        kind: "plugins",
        location: opened.location,
        namespace: opened.namespace,
        content: opened.content,
        plugins: opened.plugins,
      });
      setDraft("");
      setCurrentLocation(opened.location);
      setPageMode("view");
      return nextLocation;
    }

    if (opened.kind === "file") {
      setActiveNamespace(opened.namespace);
      setSidebarContent(opened.content);
      setPageView(null);
      setFileView({
        kind: "file",
        namespace: opened.namespace,
        file: opened.file,
      });
      setSpecialView(null);
      setDraft("");
      setFileNoteDraft(opened.file.note);
      setCurrentLocation(nextLocation);
      setFileMode("detail");
      setHistoryEntries([]);
      setHistoryError(null);
      setSelectedHistoryRevisionId(null);
      setSelectedHistorySnapshot(null);
      setSelectedHistoryError(null);
      setIsSelectedHistoryLoading(false);
      return nextLocation;
    }

    setActiveNamespace(opened.namespace);
    setSidebarContent(opened.content);
    setPageView({
      kind: "page",
      namespace: opened.namespace,
      page: opened.page,
    });
    setFileView(null);
    setSpecialView(null);
    setDraft(opened.page.content);
    setCurrentLocation(nextLocation);
    setPageMode("view");
    setHistoryEntries([]);
    setHistoryError(null);
    setSelectedHistoryRevisionId(null);
    setSelectedHistorySnapshot(null);
    setSelectedHistoryError(null);
    setIsSelectedHistoryLoading(false);
    return nextLocation;
  }, []);

  const saveCurrentDraft = useCallback(
    async ({ showMessage = false }: { showMessage?: boolean } = {}) => {
      const currentPageView = pageViewRef.current;
      const nextContent = draftRef.current;

      if (
        !currentPageView ||
        currentPageView.isReadOnly ||
        currentPageView.page.content === nextContent
      ) {
        return true;
      }

      if (isSavingRef.current) {
        return false;
      }

      isSavingRef.current = true;
      setIsSaving(true);
      setError(null);
      if (showMessage) {
        setSavedMessage(null);
      }

      try {
        const saved = await savePage(
          currentPageView.namespace.id,
          currentPageView.page.path,
          nextContent,
        );
        setPageView({
          kind: "page",
          namespace: saved.namespace,
          page: saved.page,
        });
        pageViewRef.current = {
          kind: "page",
          namespace: saved.namespace,
          page: saved.page,
        };
        setActiveNamespace(saved.namespace);
        setSidebarContent(saved.content);
        setDraft(saved.page.content);
        draftRef.current = saved.page.content;
        setCurrentLocation(saved.location);
        if (showMessage) {
          setSavedMessage("保存しました");
        }
        if (pageMode === "history") {
          const entries = await listPageHistory(saved.namespace.id, saved.page.path);
          setHistoryEntries(entries);
          setSelectedHistoryRevisionId(null);
          setSelectedHistorySnapshot(null);
          setSelectedHistoryError(null);
          setIsSelectedHistoryLoading(false);
        }
        return true;
      } catch (caught) {
        setError(errorMessage(caught));
        return false;
      } finally {
        isSavingRef.current = false;
        setIsSaving(false);
      }
    },
    [pageMode],
  );

  const handlePluginWriteCurrent = useCallback(
    async (nextContent: string) => {
      const currentPageView = pageViewRef.current;

      if (!currentPageView) {
        throw new Error("書き込み対象のページがありません。");
      }
      if (currentPageView.isReadOnly) {
        throw new Error("読み取り専用ページは書き込めません。");
      }
      if (isSavingRef.current) {
        throw new Error("保存中のため、ページを書き込めません。");
      }

      isSavingRef.current = true;
      setIsSaving(true);
      setError(null);
      setDraft(nextContent);
      draftRef.current = nextContent;

      try {
        const saved = await savePage(
          currentPageView.namespace.id,
          currentPageView.page.path,
          nextContent,
        );
        setPageView({
          kind: "page",
          namespace: saved.namespace,
          page: saved.page,
        });
        pageViewRef.current = {
          kind: "page",
          namespace: saved.namespace,
          page: saved.page,
        };
        setActiveNamespace(saved.namespace);
        setSidebarContent(saved.content);
        setDraft(saved.page.content);
        draftRef.current = saved.page.content;
        setCurrentLocation(saved.location);
        if (pageMode === "history") {
          const entries = await listPageHistory(saved.namespace.id, saved.page.path);
          setHistoryEntries(entries);
          setSelectedHistoryRevisionId(null);
          setSelectedHistorySnapshot(null);
          setSelectedHistoryError(null);
          setIsSelectedHistoryLoading(false);
        }
      } catch (caught) {
        setError(errorMessage(caught));
        throw caught;
      } finally {
        isSavingRef.current = false;
        setIsSaving(false);
      }
    },
    [pageMode],
  );

  const readPluginPage = useCallback(
    async (ref: PluginPageRef): Promise<PluginPageSnapshot> => {
      if ("location" in ref) {
        const opened = await openLocation(ref.location, activeNamespace?.id ?? null);
        if (opened.kind !== "page") {
          throw new Error("指定した location はページではありません。");
        }
        return pluginPageSnapshot(opened.page);
      }

      return pluginPageSnapshot(await readPage(ref.namespaceId, ref.path));
    },
    [activeNamespace],
  );

  const writePluginPage = useCallback(
    async (ref: PluginPageRef, nextContent: string): Promise<PluginPageSnapshot> => {
      const target = await resolvePluginPageTarget(ref, activeNamespace?.id ?? null);
      if (target.isVirtual) {
        throw new Error("指定したページはまだ存在しません。page.create を使ってください。");
      }
      if (isCurrentPluginPageTarget(target, pageViewRef.current)) {
        await handlePluginWriteCurrent(nextContent);
        const currentPage = pageViewRef.current?.page;
        if (!currentPage) {
          throw new Error("保存後のページを読み込めません。");
        }
        return pluginPageSnapshot(currentPage);
      }

      const saved = await savePage(target.namespaceId, target.path, nextContent);
      if (activeNamespace?.id === saved.namespace.id) {
        setActiveNamespace(saved.namespace);
        setSidebarContent(saved.content);
      }
      return pluginPageSnapshot(saved.page);
    },
    [activeNamespace, handlePluginWriteCurrent],
  );

  const createPluginPage = useCallback(
    async (ref: PluginPageRef, content: string): Promise<PluginPageSnapshot> => {
      const target = await resolvePluginPageTarget(ref, activeNamespace?.id ?? null);
      if (!target.isVirtual) {
        throw new Error("指定したページは既に存在します。");
      }

      const saved = await savePage(target.namespaceId, target.path, content);
      if (activeNamespace?.id === saved.namespace.id) {
        setActiveNamespace(saved.namespace);
        setSidebarContent(saved.content);
      }
      return pluginPageSnapshot(saved.page);
    },
    [activeNamespace],
  );

  const deletePluginPage = useCallback(
    async (ref: PluginPageRef) => {
      const target = await resolvePluginPageTarget(ref, activeNamespace?.id ?? null);
      const detail = await deletePage(target.namespaceId, target.path);
      if (activeNamespace?.id === detail.namespace.id) {
        setActiveNamespace(detail.namespace);
        setSidebarContent(detail.content);
      }
      if (isCurrentPluginPageTarget(target, pageViewRef.current)) {
        setPageView(null);
        pageViewRef.current = null;
        setDraft("");
        draftRef.current = "";
        setCurrentLocation(detail.namespace.default_location);
      }
    },
    [activeNamespace],
  );

  const navigate = useCallback(
    async (
      rawLocation: string,
      mode: "push" | "replace" | "history" = "push",
      sourceNamespace = activeNamespace,
    ) => {
      if (!(await saveCurrentDraft())) {
        return;
      }

      setError(null);
      setSavedMessage(null);
      const opened = await openLocation(rawLocation, sourceNamespace?.id ?? null);
      const nextLocation = applyOpenedLocation(opened);

      if (mode === "history") {
        return;
      }

      setHistory((current) => {
        const base =
          mode === "replace" ? current.slice(0, historyIndex) : current.slice(0, historyIndex + 1);
        const last = base[base.length - 1];
        const next = last === nextLocation ? base : [...base, nextLocation];
        setHistoryIndex(next.length - 1);
        return next;
      });
    },
    [activeNamespace, applyOpenedLocation, historyIndex, saveCurrentDraft],
  );

  const reloadCurrentLocation = useCallback(async () => {
    setError(null);
    setSavedMessage(null);

    try {
      const sourceNamespaceId = pageViewRef.current?.namespace.id ?? activeNamespace?.id ?? null;
      const opened = await openLocation(currentLocation, sourceNamespaceId);
      applyOpenedLocation(opened);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, [activeNamespace?.id, applyOpenedLocation, currentLocation]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void listen<NamespaceChangedEvent>("content:namespace-changed", (event) => {
      const currentNamespaceId = pageViewRef.current?.namespace.id ?? activeNamespace?.id ?? null;
      if (isSavingRef.current || currentNamespaceId !== event.payload.namespace_id) {
        return;
      }

      void reloadCurrentLocation();
    }).then((stopListening) => {
      if (disposed) {
        stopListening();
      } else {
        unlisten = stopListening;
      }
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [activeNamespace?.id, reloadCurrentLocation]);

  const pushHistoryLocation = useCallback(
    (nextLocation: string) => {
      setHistory((current) => {
        const base = current.slice(0, historyIndex + 1);
        const last = base[base.length - 1];
        const next = last === nextLocation ? base : [...base, nextLocation];
        setHistoryIndex(next.length - 1);
        return next;
      });
    },
    [historyIndex],
  );

  const handleDeleteContent = useCallback(
    async (path: string, kind: "page" | "folder" | "file") => {
      if (!activeNamespace) {
        return;
      }
      const title = path.split("/").pop() ?? path;
      if (!window.confirm(`${title} を削除しますか？`)) {
        return;
      }
      if (!(await saveCurrentDraft())) {
        return;
      }

      setError(null);
      setSavedMessage(null);
      try {
        const detail =
          kind === "page"
            ? await deletePage(activeNamespace.id, path)
            : kind === "folder"
              ? await deleteFolder(activeNamespace.id, path)
              : await deleteFile(activeNamespace.id, path);
        setActiveNamespace(detail.namespace);
        setSidebarContent(detail.content);
        setSavedMessage("削除しました");

        const isCurrentPage = pageView?.page.path === path;
        const isCurrentFile = fileView?.file.path === path;
        const isCurrentInFolder =
          kind === "folder" &&
          ((pageView?.page.path.startsWith(`${path}/`) ?? false) ||
            (fileView?.file.path.startsWith(`${path}/`) ?? false));
        if (
          (kind === "page" && isCurrentPage) ||
          (kind === "file" && isCurrentFile) ||
          isCurrentInFolder
        ) {
          await navigate(detail.namespace.pages_location, "replace", detail.namespace);
        } else if (specialView?.kind === "pages") {
          setSpecialView({ ...specialView, namespace: detail.namespace, content: detail.content });
        }
      } catch (caught) {
        setError(errorMessage(caught));
      }
    },
    [activeNamespace, fileView, navigate, pageView, saveCurrentDraft, specialView],
  );

  const handleOpenDeletedContent = useCallback(
    async (item: DeletedContentSummary) => {
      if (!activeNamespace) {
        return;
      }
      setError(null);
      setSavedMessage(null);
      try {
        if (item.content_kind === "page") {
          const page = await readDeletedPage(activeNamespace.id, item.file_id);
          setPageView({ kind: "page", namespace: activeNamespace, page, isReadOnly: true });
          pageViewRef.current = {
            kind: "page",
            namespace: activeNamespace,
            page,
            isReadOnly: true,
          };
          setFileView(null);
          setSpecialView(null);
          setDraft(page.content);
          draftRef.current = page.content;
          setPageMode("view");
        } else {
          const file = await readDeletedFile(activeNamespace.id, item.file_id);
          setFileView({ kind: "file", namespace: activeNamespace, file, isReadOnly: true });
          setPageView(null);
          pageViewRef.current = null;
          setSpecialView(null);
          setDraft("");
          draftRef.current = "";
          setFileNoteDraft(file.note);
          setFileMode("detail");
        }
        setCurrentLocation(item.location);
        setHistoryEntries([]);
        setHistoryError(null);
        setSelectedHistoryRevisionId(null);
        setSelectedHistorySnapshot(null);
        setSelectedHistoryError(null);
        setIsSelectedHistoryLoading(false);
      } catch (caught) {
        setError(errorMessage(caught));
      }
    },
    [activeNamespace],
  );

  const handleRestoreDeletedContent = useCallback(
    async (item: DeletedContentSummary) => {
      if (!activeNamespace) {
        return;
      }
      setError(null);
      setSavedMessage(null);
      try {
        const detail = await restoreDeletedContent(activeNamespace.id, item.file_id);
        const items = await listDeletedContent(detail.namespace.id);
        setActiveNamespace(detail.namespace);
        setSidebarContent(detail.content);
        setSpecialView({
          kind: "deletedPages",
          location: `${detail.namespace.name}:Special:DeletedPages`,
          namespace: detail.namespace,
          content: detail.content,
          items,
        });
        setPageView(null);
        setFileView(null);
        pageViewRef.current = null;
        setDraft("");
        draftRef.current = "";
        setCurrentLocation(`${detail.namespace.name}:Special:DeletedPages`);
        setSavedMessage("復活しました");
      } catch (caught) {
        setError(errorMessage(caught));
      }
    },
    [activeNamespace],
  );

  const handleToggleFavoriteContent = useCallback(
    async (path: string, isFavorite: boolean) => {
      if (!activeNamespace) {
        return;
      }

      setError(null);
      setSavedMessage(null);
      try {
        const detail = await setFavoriteContent(activeNamespace.id, path, isFavorite);
        setActiveNamespace(detail.namespace);
        setSidebarContent(detail.content);
        setSavedMessage(isFavorite ? "お気に入りに追加しました" : "お気に入りを解除しました");

        setPageView((current) => {
          if (!current || current.page.path !== path) {
            return current;
          }
          const next = {
            ...current,
            namespace: detail.namespace,
            page: { ...current.page, is_favorite: isFavorite },
          };
          pageViewRef.current = next;
          return next;
        });
        setFileView((current) => {
          if (!current || current.file.path !== path) {
            return current;
          }
          return {
            ...current,
            namespace: detail.namespace,
            file: { ...current.file, is_favorite: isFavorite },
          };
        });

        if (specialView?.kind === "favorites") {
          const items = await listFavoriteContent(detail.namespace.id);
          setSpecialView({
            kind: "favorites",
            location: specialView.location,
            namespace: detail.namespace,
            content: detail.content,
            items,
          });
        } else if (specialView?.kind === "pages") {
          setSpecialView({
            kind: "pages",
            location: specialView.location,
            namespace: detail.namespace,
            content: detail.content,
          });
        } else if (specialView?.kind === "deletedPages") {
          setSpecialView({
            ...specialView,
            namespace: detail.namespace,
            content: detail.content,
          });
        }
      } catch (caught) {
        setError(errorMessage(caught));
      }
    },
    [activeNamespace, specialView],
  );

  useEffect(() => {
    if (!isDirty || pageMode !== "view") {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void saveCurrentDraft();
    }, 3000);

    return () => window.clearTimeout(timeoutId);
  }, [draft, isDirty, pageMode, saveCurrentDraft]);

  useEffect(() => {
    const loadInitialState = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const [opened, installedPlugins] = await Promise.all([
          openInitialLocation(),
          listPlugins(),
        ]);
        setPlugins(installedPlugins);
        const location = applyOpenedLocation(opened);
        setHistory([location]);
        setHistoryIndex(0);
      } catch (caught) {
        setError(errorMessage(caught));
      } finally {
        setIsLoading(false);
      }
    };

    void loadInitialState();
  }, [applyOpenedLocation]);

  const handleCreateNamespace = async () => {
    setError(null);
    setSavedMessage(null);
    try {
      const namespace = await createNamespace(namespaceName, rootPath);
      setNamespaceName("");
      setRootPath("");
      const nextNamespaces = await listNamespaces();
      setNamespaces(nextNamespaces);
      await navigate(defaultPageLocation, "push", namespace);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const handleSelectRootPath = async () => {
    setError(null);
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "ネームスペースの保存先を選択",
      });

      if (typeof selected === "string") {
        setRootPath(selected);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const handleInstallPluginFromFolder = useCallback(async () => {
    setError(null);
    setSavedMessage(null);
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "プラグインフォルダを選択",
      });

      if (typeof selected !== "string") {
        return;
      }

      await installPluginFromFolder(selected);
      const plugins = await listPlugins();
      setPlugins(plugins);
      setSpecialView((current) =>
        current?.kind === "plugins"
          ? {
              ...current,
              plugins,
            }
          : current,
      );
      setSavedMessage("プラグインフォルダを登録しました");
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, []);

  const handleTogglePlugin = useCallback(
    async (plugin: InstalledPluginSummary, enabled: boolean) => {
      setError(null);
      setSavedMessage(null);
      try {
        await setPluginEnabled(plugin.id, enabled);
        const plugins = await listPlugins();
        setPlugins(plugins);
        setSpecialView((current) =>
          current?.kind === "plugins"
            ? {
                ...current,
                plugins,
              }
            : current,
        );
        setSavedMessage(enabled ? "プラグインを有効化しました" : "プラグインを無効化しました");
      } catch (caught) {
        setError(errorMessage(caught));
      }
    },
    [],
  );

  const handleRemovePlugin = useCallback(async (plugin: InstalledPluginSummary) => {
    setError(null);
    setSavedMessage(null);
    try {
      await removePlugin(plugin.id);
      const plugins = await listPlugins();
      setPlugins(plugins);
      setSpecialView((current) =>
        current?.kind === "plugins"
          ? {
              ...current,
              plugins,
            }
          : current,
      );
      setSavedMessage("プラグインを削除しました");
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, []);

  const handleOpenCreateDialog = (kind: CreateDialogState["kind"], parentDirectory: string) => {
    if (!activeNamespace) {
      return;
    }

    setCreateDialog({
      kind,
      parentDirectory,
      name: kind === "page" ? "NewPage.md" : "NewFolder",
    });
  };

  const handleCloseCreateDialog = () => {
    setCreateDialog(null);
  };

  const handleSubmitCreateDialog = async () => {
    if (!activeNamespace || !createDialog) {
      return;
    }

    const path = createPathFromDialog(createDialog);
    if (!path) {
      setError("名前を入力してください。");
      return;
    }

    setError(null);
    setSavedMessage(null);
    try {
      if (!(await saveCurrentDraft())) {
        return;
      }

      if (createDialog.kind === "folder") {
        const detail = await createFolder(activeNamespace.id, path);
        setActiveNamespace(detail.namespace);
        setSidebarContent(detail.content);
        if (specialView?.kind === "pages") {
          setSpecialView({
            kind: "pages",
            location: specialView.location,
            namespace: detail.namespace,
            content: detail.content,
          });
        }
      } else {
        const saved = await savePage(activeNamespace.id, path, "");
        const nextLocation = applyOpenedLocation({
          kind: "page",
          location: saved.location,
          namespace: saved.namespace,
          content: saved.content,
          page: saved.page,
        });
        pushHistoryLocation(nextLocation);
      }

      setCreateDialog(null);
      setSavedMessage("作成しました");
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const handleGoBack = async () => {
    if (!canGoBack) {
      return;
    }

    const nextIndex = historyIndex - 1;
    const nextLocation = history[nextIndex];
    try {
      await navigate(nextLocation, "history");
      setHistoryIndex(nextIndex);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const handleGoForward = async () => {
    if (!canGoForward) {
      return;
    }

    const nextIndex = historyIndex + 1;
    const nextLocation = history[nextIndex];
    try {
      await navigate(nextLocation, "history");
      setHistoryIndex(nextIndex);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const updateShortcutBinding = (commandId: string, binding: string) => {
    setShortcutBindings((current) => {
      const next = { ...current, [commandId]: binding };
      saveShortcutBindings(next);
      return next;
    });
  };

  const resetShortcutBindings = () => {
    const next = defaultShortcutBindings();
    saveShortcutBindings(next);
    setShortcutBindings(next);
  };

  const executeCommand = (commandId: string) => {
    if (commandId === "search.global") {
      if (activeNamespace) setGlobalSearchRequestId((current) => current + 1);
    } else if (commandId === "search.page") {
      if (pageView) setPageSearchRequestId((current) => current + 1);
    } else if (commandId === "navigation.back") {
      void handleGoBack();
    } else if (commandId === "navigation.forward") {
      void handleGoForward();
    } else if (commandId === "view.reload") {
      void reloadCurrentLocation();
    } else if (commandId === "shortcuts.open") {
      void navigate("Special:Shortcuts");
    } else if (commandId === "commands.open") {
      void navigate("Special:Commands");
    }
  };

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const command = shortcutCommandForEvent(event, shortcutCommands, shortcutBindings);
      if (!command) return;
      if (
        isEditableShortcutTarget(event.target) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        return;
      }
      event.preventDefault();
      executeCommand(command.id);
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  });

  const handleModeChange = async (mode: PageMode) => {
    if (!pageView) {
      return;
    }

    if (mode === "view") {
      setPageMode("view");
      return;
    }

    if (!(await saveCurrentDraft())) {
      return;
    }

    setPageMode("history");
    setHistoryError(null);
    if (historyEntries.length > 0) {
      return;
    }

    setIsHistoryLoading(true);
    try {
      const entries = await listPageHistory(pageView.namespace.id, pageView.page.path);
      setHistoryEntries(entries);
    } catch (caught) {
      setHistoryError(errorMessage(caught));
    } finally {
      setIsHistoryLoading(false);
    }
  };

  const handleFileModeChange = async (mode: FileMode) => {
    if (!fileView) {
      return;
    }

    if (mode === "detail") {
      setFileMode("detail");
      return;
    }

    setFileMode("history");
    setHistoryError(null);
    if (historyEntries.length > 0) {
      return;
    }

    setIsHistoryLoading(true);
    try {
      const entries = await listFileHistory(fileView.namespace.id, fileView.file.path);
      setHistoryEntries(entries);
    } catch (caught) {
      setHistoryError(errorMessage(caught));
    } finally {
      setIsHistoryLoading(false);
    }
  };

  const handleUploadFile = async () => {
    if (!fileView) {
      return;
    }

    setError(null);
    try {
      const selected = await open({
        multiple: false,
        title: fileView.file.is_virtual
          ? "アップロードするファイルを選択"
          : "置き換えるファイルを選択",
      });
      if (typeof selected !== "string") {
        return;
      }

      setIsFileUploading(true);
      const saved = await uploadFile(fileView.namespace.id, fileView.file.path, selected);
      setFileView({
        kind: "file",
        namespace: saved.namespace,
        file: saved.file,
      });
      setActiveNamespace(saved.namespace);
      setSidebarContent(saved.content);
      setFileNoteDraft(saved.file.note);
      setCurrentLocation(saved.location);
      setSavedMessage("保存しました");
      if (fileMode === "history") {
        const entries = await listFileHistory(saved.namespace.id, saved.file.path);
        setHistoryEntries(entries);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsFileUploading(false);
    }
  };

  const handleSaveFileNote = async () => {
    if (!fileView) {
      return;
    }

    setError(null);
    setIsFileNoteSaving(true);
    try {
      const file = await writeFileNote(fileView.namespace.id, fileView.file.path, fileNoteDraft);
      setFileView({
        kind: "file",
        namespace: fileView.namespace,
        file,
      });
      setFileNoteDraft(file.note);
      setSavedMessage("保存しました");
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsFileNoteSaving(false);
    }
  };

  const handleSelectHistoryEntry = async (entry: FileHistoryEntry) => {
    if (!pageView && !fileView) {
      return;
    }

    setSelectedHistoryRevisionId(entry.revision_id);

    if (!pageView) {
      setSelectedHistorySnapshot(null);
      setSelectedHistoryError(null);
      return;
    }

    setSelectedHistorySnapshot(null);
    setSelectedHistoryError(null);
    setIsSelectedHistoryLoading(true);
    try {
      setSelectedHistorySnapshot(
        await readPageHistorySnapshot(pageView.namespace.id, pageView.page.path, entry.revision_id),
      );
    } catch (caught) {
      setSelectedHistoryError(errorMessage(caught));
    } finally {
      setIsSelectedHistoryLoading(false);
    }
  };

  const handleCloseHistorySnapshot = () => {
    setSelectedHistoryRevisionId(null);
    setSelectedHistorySnapshot(null);
    setSelectedHistoryError(null);
  };

  const handleResolvePageMarkdownLinkStatus = useCallback(
    (target: string) => {
      if (!pageView) {
        return Promise.resolve({ location: target, exists: false, is_internal: false });
      }

      return resolveMarkdownLinkStatus(pageView.namespace.id, pageView.page.path, target);
    },
    [pageView],
  );

  const handleOpenPageMarkdownLink = useCallback(
    async (target: string) => {
      if (!pageView) {
        return;
      }

      try {
        const status = await resolveMarkdownLinkStatus(
          pageView.namespace.id,
          pageView.page.path,
          target,
        );
        if (!status.is_internal) {
          return;
        }
        await navigate(status.location);
      } catch (caught) {
        setError(errorMessage(caught));
      }
    },
    [navigate, pageView],
  );

  const handleResolvePageMarkdownImage = useCallback(
    (target: string) => {
      if (!pageView) {
        return Promise.resolve({
          content_type: null,
          data_url: null,
          exists: false,
          is_image: false,
          is_internal: false,
          location: target,
        });
      }

      return resolveMarkdownImage(pageView.namespace.id, pageView.page.path, target);
    },
    [pageView],
  );

  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        minHeight: "100vh",
        bgcolor: "#f6f8fa",
        color: "#1f2328",
      }}
    >
      <Box
        sx={{
          display: "flex",
          flex: 1,
          flexDirection: "column",
          minHeight: 0,
          overflow: "hidden",
        }}
      >
        <Box
          component="main"
          sx={{
            alignItems: "stretch",
            display: "flex",
            flexGrow: 1,
            minHeight: 0,
            overflow: "hidden",
            p: 0,
          }}
        >
          <PanelGroup
            disabled={disablePanelResizeForTests}
            id="home-workspace-panels"
            orientation="horizontal"
            style={{
              display: "flex",
              flex: 1,
              minHeight: 0,
              minWidth: 0,
              overflow: "hidden",
            }}
          >
            <Panel
              id="sidebar"
              defaultSize="280px"
              minSize="220px"
              maxSize="520px"
              groupResizeBehavior="preserve-pixel-size"
            >
              <PageSidebar
                content={sidebarContent}
                currentLocation={currentLocation}
                namespace={activeNamespace}
                searchOpenRequestId={globalSearchRequestId}
                commands={shortcutCommands}
                onCreateFolder={(parentDirectory) =>
                  handleOpenCreateDialog("folder", parentDirectory)
                }
                onCreatePage={(parentDirectory) => handleOpenCreateDialog("page", parentDirectory)}
                onDeleteContent={(path, kind) => void handleDeleteContent(path, kind)}
                onOpenLocation={(location) => void navigate(location)}
                onExecuteCommand={executeCommand}
                onToggleTerminal={() => setIsTerminalOpen((current) => !current)}
                onToggleAgent={() => setIsAgentPanelOpen((current) => !current)}
                onToggleFavorite={(path, isFavorite) =>
                  void handleToggleFavoriteContent(path, isFavorite)
                }
              />
            </Panel>
            <ResizeSeparator aria-label="サイドバーの幅" />
            <Panel id="content" minSize="320px">
              <Box
                sx={{
                  display: "flex",
                  flex: 1,
                  flexDirection: "column",
                  height: "100%",
                  minHeight: 0,
                  minWidth: 0,
                  overflow: "hidden",
                }}
              >
                <Stack spacing={2} sx={{ flex: "1 1 auto", minHeight: 0, overflow: "hidden" }}>
                  {isLoading && <Alert severity="info">読み込み中</Alert>}
                  {error && <Alert severity="error">{error}</Alert>}

                  {specialView && (
                    <Box
                      sx={{
                        bgcolor: "#ffffff",
                        display: "flex",
                        flex: "1 1 auto",
                        flexDirection: "column",
                        minHeight: 0,
                        overflow: "hidden",
                      }}
                    >
                      <MainContentTop
                        canGoBack={canGoBack}
                        canGoForward={canGoForward}
                        onGoBack={() => void handleGoBack()}
                        onGoForward={() => void handleGoForward()}
                      />
                      <Box
                        data-testid="special-page-scroll"
                        sx={{
                          flex: "1 1 auto",
                          minHeight: 0,
                          overflow: specialView.kind === "help" ? "hidden" : "auto",
                        }}
                      >
                        {specialView.kind === "namespaces" && (
                          <NamespacesSpecialPage
                            namespaceName={namespaceName}
                            namespaces={namespaces}
                            rootPath={rootPath}
                            onCreateNamespace={handleCreateNamespace}
                            onNamespaceNameChange={setNamespaceName}
                            onOpenLocation={(location) => void navigate(location)}
                            onRootPathSelect={() => void handleSelectRootPath()}
                          />
                        )}

                        {specialView.kind === "specialPages" && (
                          <SpecialPagesIndex
                            location={specialView.location}
                            pages={specialView.pages}
                            onOpenLocation={(location) => void navigate(location)}
                          />
                        )}

                        {specialView.kind === "help" && (
                          <HelpSpecialPage
                            document={specialView.document}
                            documents={specialView.documents}
                            location={specialView.location}
                            onOpenLocation={(location) => void navigate(location)}
                          />
                        )}

                        {specialView.kind === "shortcuts" && (
                          <ShortcutsSpecialPage
                            bindings={shortcutBindings}
                            commands={shortcutCommands}
                            location={specialView.location}
                            onBindingChange={updateShortcutBinding}
                            onReset={resetShortcutBindings}
                          />
                        )}

                        {specialView.kind === "commands" && (
                          <CommandsSpecialPage
                            commands={shortcutCommands}
                            location={specialView.location}
                            onExecute={executeCommand}
                          />
                        )}

                        {specialView.kind === "pages" && (
                          <PagesSpecialPage
                            content={specialView.content}
                            namespace={specialView.namespace}
                            onOpenLocation={(location) => void navigate(location)}
                          />
                        )}

                        {specialView.kind === "deletedPages" && (
                          <DeletedPagesSpecialPage
                            items={specialView.items}
                            namespace={specialView.namespace}
                            onOpenDeletedContent={(item) => void handleOpenDeletedContent(item)}
                            onRestoreDeletedContent={(item) =>
                              void handleRestoreDeletedContent(item)
                            }
                          />
                        )}

                        {specialView.kind === "favorites" && (
                          <FavoritesSpecialPage
                            items={specialView.items}
                            namespace={specialView.namespace}
                            onOpenLocation={(location) => void navigate(location)}
                          />
                        )}

                        {specialView.kind === "categories" && (
                          <CategoriesSpecialPage
                            categories={specialView.categories}
                            namespace={specialView.namespace}
                            onOpenLocation={(location) => void navigate(location)}
                          />
                        )}

                        {specialView.kind === "plugins" && (
                          <PluginsSpecialPage
                            namespace={specialView.namespace}
                            plugins={specialView.plugins}
                            onInstallFromFolder={() => void handleInstallPluginFromFolder()}
                            onReadPluginDocumentation={(plugin) =>
                              readPluginDocumentation(plugin.id)
                            }
                            onRemovePlugin={(plugin) => void handleRemovePlugin(plugin)}
                            onTogglePlugin={(plugin, enabled) =>
                              void handleTogglePlugin(plugin, enabled)
                            }
                          />
                        )}
                      </Box>
                    </Box>
                  )}

                  {pageView && (
                    <PageSurface
                      backlinks={pageView.page.backlinks}
                      draft={draft}
                      editorKey={`${pageView.namespace.id}:${pageView.page.path}`}
                      historyEntries={historyEntries}
                      historyError={historyError}
                      isHistoryLoading={isHistoryLoading}
                      isDirty={isDirty}
                      isSaving={isSaving}
                      isVirtual={pageView.page.is_virtual ?? false}
                      isFavorite={pageView.page.is_favorite ?? false}
                      mode={pageMode}
                      pageSearchRequestId={pageSearchRequestId}
                      canGoBack={canGoBack}
                      canGoForward={canGoForward}
                      pageContext={{
                        namespaceId: pageView.namespace.id,
                        namespaceName: pageView.namespace.name,
                        path: pageView.page.path,
                        location: pageView.page.location,
                        title: pageView.page.title,
                      }}
                      plugins={plugins}
                      readOnly={pageView.isReadOnly ?? false}
                      onDraftChange={setDraft}
                      onCategoriesChange={(categories) =>
                        setDraft(updateMarkdownCategories(draftRef.current, categories))
                      }
                      onGoBack={() => void handleGoBack()}
                      onGoForward={() => void handleGoForward()}
                      onModeChange={(mode) => void handleModeChange(mode)}
                      onToggleFavorite={() =>
                        void handleToggleFavoriteContent(
                          pageView.page.path,
                          !(pageView.page.is_favorite ?? false),
                        )
                      }
                      onOpenLocation={(location) => void navigate(location)}
                      onOpenMarkdownLink={(target) => void handleOpenPageMarkdownLink(target)}
                      onPluginCreatePage={createPluginPage}
                      onPluginDeletePage={deletePluginPage}
                      onPluginOpenLocation={async (location) => {
                        await navigate(location);
                      }}
                      onPluginReadPage={readPluginPage}
                      onPluginWriteCurrent={handlePluginWriteCurrent}
                      onPluginWritePage={writePluginPage}
                      onResolveMarkdownImage={handleResolvePageMarkdownImage}
                      onResolveMarkdownLinkStatus={handleResolvePageMarkdownLinkStatus}
                      onSelectHistoryEntry={handleSelectHistoryEntry}
                      onCloseHistorySnapshot={handleCloseHistorySnapshot}
                      selectedHistoryRevisionId={selectedHistoryRevisionId}
                      selectedHistorySnapshot={selectedHistorySnapshot}
                      selectedHistoryError={selectedHistoryError}
                      isSelectedHistoryLoading={isSelectedHistoryLoading}
                    />
                  )}

                  {fileView && (
                    <FileSurface
                      file={fileView.file}
                      historyEntries={historyEntries}
                      historyError={historyError}
                      isHistoryLoading={isHistoryLoading}
                      isNoteSaving={isFileNoteSaving}
                      isUploading={isFileUploading}
                      mode={fileMode}
                      noteDraft={fileNoteDraft}
                      readOnly={fileView.isReadOnly ?? false}
                      canGoBack={canGoBack}
                      canGoForward={canGoForward}
                      onGoBack={() => void handleGoBack()}
                      onGoForward={() => void handleGoForward()}
                      onModeChange={(mode) => void handleFileModeChange(mode)}
                      onNoteChange={setFileNoteDraft}
                      onOpenLocation={(location) => void navigate(location)}
                      onSaveNote={() => void handleSaveFileNote()}
                      onSelectHistoryEntry={handleSelectHistoryEntry}
                      onToggleFavorite={() =>
                        void handleToggleFavoriteContent(
                          fileView.file.path,
                          !(fileView.file.is_favorite ?? false),
                        )
                      }
                      onUpload={() => void handleUploadFile()}
                      selectedHistoryRevisionId={selectedHistoryRevisionId}
                    />
                  )}
                </Stack>
              </Box>
            </Panel>
            {isAgentPanelOpen && activeNamespace && pluginPanel && (
              <>
                <ResizeSeparator aria-label={`${pluginPanel.contribution.name} の幅`} />
                <Panel
                  id="agent"
                  defaultSize="360px"
                  minSize="280px"
                  maxSize="720px"
                  groupResizeBehavior="preserve-pixel-size"
                >
                  <RightPanel
                    title={pluginPanel.contribution.name}
                    onClose={() => setIsAgentPanelOpen(false)}
                  >
                    <PluginPanelHost
                      context={{
                        location: currentLocation,
                        namespaceName: activeNamespace.name,
                      }}
                      contribution={pluginPanel.contribution}
                      plugin={pluginPanel.plugin}
                      workspace={activeNamespace.root_path}
                    />
                  </RightPanel>
                </Panel>
              </>
            )}
          </PanelGroup>
        </Box>
        {isTerminalOpen && <TerminalPanel onClose={() => setIsTerminalOpen(false)} />}
      </Box>
      <Snackbar
        open={savedMessage !== null}
        autoHideDuration={4000}
        onClose={() => setSavedMessage(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <Alert severity="success" variant="filled" onClose={() => setSavedMessage(null)}>
          {savedMessage}
        </Alert>
      </Snackbar>
      <Dialog
        open={createDialog !== null}
        onClose={handleCloseCreateDialog}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>
          {createDialog?.kind === "folder" ? "フォルダー作成" : "ページ作成"}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ pt: 1 }}>
            <TextField
              autoFocus
              fullWidth
              label={createDialog?.kind === "folder" ? "フォルダー名" : "ページ名"}
              size="small"
              value={createDialog?.name ?? ""}
              onChange={(event) =>
                setCreateDialog((current) =>
                  current ? { ...current, name: event.target.value } : current,
                )
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSubmitCreateDialog();
                }
              }}
            />
            {createDialog?.parentDirectory && (
              <TextField
                fullWidth
                label="作成先"
                size="small"
                value={createDialog.parentDirectory}
                slotProps={{
                  input: {
                    readOnly: true,
                  },
                }}
              />
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseCreateDialog}>キャンセル</Button>
          <Button variant="contained" onClick={() => void handleSubmitCreateDialog()}>
            作成
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

type PluginPageTarget = {
  namespaceId: string;
  path: string;
  isVirtual: boolean;
};

async function resolvePluginPageTarget(
  ref: PluginPageRef,
  sourceNamespaceId: string | null,
): Promise<PluginPageTarget> {
  if ("location" in ref) {
    const opened = await openLocation(ref.location, sourceNamespaceId);
    if (opened.kind !== "page") {
      throw new Error("指定した location はページではありません。");
    }
    return {
      namespaceId: opened.namespace.id,
      path: opened.page.path,
      isVirtual: opened.page.is_virtual === true,
    };
  }

  const page = await readPage(ref.namespaceId, ref.path);
  return {
    namespaceId: page.namespace_id,
    path: page.path,
    isVirtual: page.is_virtual === true,
  };
}

function isCurrentPluginPageTarget(target: PluginPageTarget, current: PageView | null) {
  return (
    current?.namespace.id === target.namespaceId &&
    current.page.path === target.path &&
    current.isReadOnly !== true
  );
}

function pluginPageSnapshot(page: PageContent): PluginPageSnapshot {
  const parsedMarkdown = markdownContext(page.content);
  return {
    namespaceId: page.namespace_id,
    path: page.path,
    location: page.location,
    title: page.title,
    content: page.content,
    frontmatter: parsedMarkdown.frontmatter,
    body: parsedMarkdown.body,
    isDirty: false,
    isReadOnly: false,
  };
}

function ResizeSeparator({ "aria-label": ariaLabel }: { "aria-label": string }) {
  return (
    <PanelResizeHandle
      aria-label={ariaLabel}
      style={{
        backgroundColor: "transparent",
        cursor: "col-resize",
        marginLeft: -4,
        marginRight: -4,
        width: 8,
        zIndex: 2,
      }}
    />
  );
}

function errorMessage(error: unknown) {
  if (typeof error === "string") {
    return error;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "エラーが発生しました。";
}

function createPathFromDialog(dialog: CreateDialogState) {
  const name = dialog.name.trim();
  if (!name) {
    return "";
  }

  const normalizedName = dialog.kind === "page" && !name.endsWith(".md") ? `${name}.md` : name;

  return joinManagedPath(dialog.parentDirectory, normalizedName);
}

function joinManagedPath(parentDirectory: string, name: string) {
  const parent = parentDirectory.trim().replace(/\/+$/, "");
  const child = name.trim().replace(/^\/+/, "");
  return parent ? `${parent}/${child}` : child;
}
