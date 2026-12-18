import PrList from "./PrList";

interface ListViewProps {
  listDef: { id: string; label: string } | undefined;
  nodeId: string;
  projectId: string;
  mobile: boolean;
  onBack: (() => void) | undefined;
}

export function ListView({ listDef, nodeId, projectId, mobile, onBack }: ListViewProps) {
  if (!listDef) return null;

  return (
    <PrList
      key={listDef.id}
      nodeId={nodeId}
      projectId={projectId}
      list={listDef}
      mobile={mobile}
      onBack={onBack}
    />
  );
}
