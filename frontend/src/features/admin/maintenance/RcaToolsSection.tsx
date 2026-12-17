import { useMutation, useQueryClient } from '@tanstack/react-query';
import { allowedToolsKey, allowedToolsPath, useAllowedTools, type AllowedTools } from '@/api/rca';
import { api } from '@/lib/http';
import { Card, Section, Stack, Switch, Text, useToast } from '@/ui';

const TOOLS: [keyof AllowedTools, string, string][] = [
  ['run_details', 'Run details', 'An agent reads run summaries, item lists and single items from Qym.'],
  ['commit_results', 'Commit results', 'The investigator writes verified findings to Qym while it works.'],
];

/** Which built-in tools project managers may enable for their root cause agents. */
export function RcaToolsSection() {
  const qc = useQueryClient();
  const toast = useToast();
  const allowed = useAllowedTools();
  const save = useMutation({
    mutationFn: (next: AllowedTools) => api.put<AllowedTools>(allowedToolsPath, next),
    onSuccess: (data) => qc.setQueryData(allowedToolsKey, data),
    onError: () => toast.show('Could not save the allowed tools', { tone: 'error' }),
  });
  if (!allowed.data) return null;
  const data = allowed.data;
  return (
    <Section
      title="Root cause agent tools"
      description="Tools that project managers may enable in Project settings. A tool that is not allowed here stops working in every project."
    >
      <Card compact>
        <Stack gap="sm">
          {TOOLS.map(([key, label, detail]) => (
            <Stack key={key} direction="row" align="center" wrap>
              <Switch
                isSelected={data[key]}
                isDisabled={save.isPending}
                onChange={(on) => save.mutate({ ...data, [key]: on })}
              >
                {label}
              </Switch>
              <Text variant="sm" tone="muted">
                {detail}
              </Text>
            </Stack>
          ))}
        </Stack>
      </Card>
    </Section>
  );
}
