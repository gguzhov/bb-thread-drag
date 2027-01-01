import { useState, useEffect, useRef } from "react";
import {
  experimental_Icon as Icon,
  experimental_copyToClipboard as copyToClipboard,
  useSdk,
  type PluginSidebarProject as Project,
} from "@get-bb/plugin-sdk/app";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { projectFolder, openFolder, type Folder } from "./project-folder.ts";

function FolderActions({ projectId }: { projectId: string }) {
  const sdk = useSdk();
  const [folder, setFolder] = useState<Folder | null>();
  useEffect(() => {
    let current = true;
    projectFolder(sdk, projectId).then(
      (value) => { if (current) setFolder(value); },
      () => { if (current) setFolder(null); },
    );
    return () => { current = false; };
  }, [sdk, projectId]);

  const status = folder === undefined ? "Проверяю папку…" :
    folder?.path ?? "Основная папка проекта недоступна";
  const environmentId = folder?.environmentId;
  return (
    <>
      <Dropdown.Item
        className="td-project-action"
        title={folder && !environmentId ? "Нужны доступная папка на Mac и плагин Directory in Finder" : status}
        disabled={!environmentId}
        onSelect={() => {
          if (environmentId) void openFolder(sdk, environmentId).catch(() =>
            toast.error("Не удалось открыть папку проекта в Finder. Проверьте подключение диска и Mac."),
          );
        }}
      >
        <Icon name="FolderOpen" fallback="Folder" />Open in Finder
      </Dropdown.Item>
      <Dropdown.Item
        className="td-project-action"
        title={status}
        disabled={!folder}
        onSelect={async () => {
          if (!folder) return;
          const ok = await copyToClipboard({ text: folder.path }).catch(() => false);
          if (ok) toast.success("Путь к проекту скопирован");
          else toast.error("Не удалось скопировать путь");
        }}
      >
        <Icon name="Copy" />Copy path
      </Dropdown.Item>
      <Dropdown.Separator className="td-project-divider" />
    </>
  );
}

export function ProjectMenu({ project, onRename, onNavigate }: {
  project: Project;
  onRename: () => void;
  onNavigate: () => void;
}) {
  const rename = useRef(false);
  const [open, setOpen] = useState(false);
  const preview = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const previous = useRef<HTMLElement | null>(null);
  const cancelTimer = () => window.clearTimeout(timer.current);
  useEffect(() => cancelTimer, []);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // Colour and Icon are portals from other React roots. Track the DOM boundary.
  useEffect(() => {
    if (!open || !preview.current) return;
    function track(event: PointerEvent) {
      if (!preview.current) return;
      const next = event.target;
      cancelTimer();
      if (next instanceof Node &&
          (trigger.current?.contains(next) || menu.current?.contains(next))) return;
      timer.current = window.setTimeout(() => setOpen(false), 200);
    }
    function pin(event: PointerEvent) {
      if (event.target instanceof Node && menu.current?.contains(event.target)) keepOpen();
    }
    document.addEventListener("pointerover", track, true);
    document.addEventListener("pointerdown", pin, true);
    return () => {
      document.removeEventListener("pointerover", track, true);
      document.removeEventListener("pointerdown", pin, true);
    };
  }, [open]);
  function keepOpen() {
    cancelTimer();
    preview.current = false;
  }
  return (
    <Dropdown.Root modal={false} open={open} onOpenChange={(value) => {
      keepOpen();
      setOpen(value);
    }}>
      <Dropdown.Trigger
        ref={trigger}
        className="td-project-actions"
        aria-label={`Действия с проектом «${project.name}»`}
        onPointerEnter={(event) => {
          cancelTimer();
          if (open || event.pointerType !== "mouse" || event.buttons) return;
          timer.current = window.setTimeout(() => {
            if (document.querySelector('[role="menu"][data-state="open"]')) return;
            previous.current = document.activeElement as HTMLElement | null;
            preview.current = true;
            setOpen(true);
          }, 260);
        }}
        onPointerLeave={open ? undefined : cancelTimer}
        onPointerDown={(event) => {
          if (preview.current && event.button === 0) event.preventDefault();
          keepOpen();
        }}
      >
        <Icon name="MoreHorizontal" fallback="Ellipsis" />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          className="td-project-menu"
          aria-label={project.name}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          ref={menu}
          onKeyDownCapture={keepOpen}
          onCloseAutoFocus={(event) => {
            if (rename.current) {
              event.preventDefault();
              rename.current = false;
              onRename();
            } else if (preview.current) {
              event.preventDefault();
              preview.current = false;
              previous.current?.focus({ preventScroll: true });
            }
          }}
        >
          {!project.isPersonal && <FolderActions projectId={project.id} />}
          <Dropdown.Item className="td-project-action" onSelect={() => { rename.current = true; }}>
            <Icon name="Edit" fallback="Pencil" />Rename
          </Dropdown.Item>
          {/* Both BB appearance plugins insert their items before this exact menu label. */}
          <Dropdown.Item asChild>
            <a className="td-project-action td-bb-settings" href={project.settingsHref} title="Настройки проекта в BB"
              onClick={(event) => {
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
                  onNavigate();
              }}
            >
              <Icon name="Settings" />Project settings
            </a>
          </Dropdown.Item>
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function ProjectRename({ project, close }: { project: Project; close: () => void }) {
  const sdk = useSdk();
  const finished = useRef(false);
  async function finish(value: string) {
    if (finished.current) return;
    finished.current = true;
    const name = value.trim();
    if (name && name !== project.name) {
      try {
        await sdk.projects.update({ projectId: project.id, name });
      } catch {
        toast.error("Не удалось переименовать проект");
      }
    }
    close();
  }
  return (
    <input
      className="td-rename"
      aria-label="Название проекта"
      autoFocus
      defaultValue={project.name}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => void finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          finished.current = true;
          close();
        }
        if (event.key === "Enter") void finish(event.currentTarget.value);
      }}
    />
  );
}
