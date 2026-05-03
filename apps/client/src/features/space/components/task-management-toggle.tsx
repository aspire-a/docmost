import { Switch, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import React from "react";
import { useTranslation } from "react-i18next";
import {
  ResponsiveSettingsContent,
  ResponsiveSettingsControl,
  ResponsiveSettingsRow,
} from "@/components/ui/responsive-settings-row.tsx";
import { useUpdateSpaceMutation } from "@/features/space/queries/space-query.ts";
import { ISpace } from "@/features/space/types/space.types.ts";
import { useAtom } from "jotai";
import { treeDataAtom } from "@/features/page/tree/atoms/tree-data-atom.ts";

interface TaskManagementToggleProps {
  space: ISpace;
}

export default function TaskManagementToggle({
  space,
}: TaskManagementToggleProps) {
  const { t } = useTranslation();
  const updateSpaceMutation = useUpdateSpaceMutation();
  const [, setTreeData] = useAtom(treeDataAtom);
  const enabled = space.settings?.taskManagement?.enabled === true;

  const clearCurrentSpaceTree = () => {
    setTreeData((nodes) => nodes.filter((node) => node.spaceId !== space.id));
  };

  const applyChange = async (value: boolean) => {
    try {
      await updateSpaceMutation.mutateAsync({
        spaceId: space.id,
        taskManagement: { enabled: value },
      });
      clearCurrentSpaceTree();
    } catch {
      // error handled by mutation
    }
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.checked;

    if (value) {
      applyChange(true);
      return;
    }

    modals.openConfirmModal({
      title: t("Disable task-management mode"),
      children: (
        <Text size="sm">
          {t(
            "Task-management sync will stop. Generated pages, task data, and history are preserved.",
          )}
        </Text>
      ),
      centered: true,
      labels: { confirm: t("Confirm"), cancel: t("Cancel") },
      confirmProps: { color: "red" },
      onConfirm: () => applyChange(false),
    });
  };

  return (
    <ResponsiveSettingsRow>
      <ResponsiveSettingsContent>
        <Text size="md">{t("Task-management mode")}</Text>
        <Text size="sm" c="dimmed">
          {enabled
            ? t("Task-management mode is active for this space.")
            : t(
                "Task-management sync is stopped; generated pages, task data, and history are preserved.",
              )}
        </Text>
      </ResponsiveSettingsContent>
      <ResponsiveSettingsControl>
        <Switch
          checked={enabled}
          onChange={handleChange}
          disabled={updateSpaceMutation.isPending}
          aria-label={t("Toggle task-management mode")}
        />
      </ResponsiveSettingsControl>
    </ResponsiveSettingsRow>
  );
}
