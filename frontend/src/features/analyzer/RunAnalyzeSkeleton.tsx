/**
 * The Analyze run workspace while the analyzer config or the run loads: the loaded sections (Setup with its four
 * subsections, then Targets) under their real titles, each body a bone of its loaded height at 1440 px. One component
 * for the route skeleton, the config wait in RunShell and the run wait in RunAnalyze, so nothing moves as they hand
 * over. Keep it light: the route skeleton is in the main chunk.
 */
import { Bone, ReportSection, SkeletonFrame, Subsection } from '@/ui';
import s from './analyzer.module.css';

/** Measured body heights of the loaded subsections (1440 px, two metrics, three mapping rows). */
const H = { run: 73, mapping: 150, contents: 97, instructions: 91, targets: 440 };

export function RunAnalyzeSkeleton() {
  return (
    <SkeletonFrame label="Loading auto-analysis" className={s.workspace}>
      <ReportSection
        id="analysis-setup-skeleton"
        title="Setup"
        description="The metrics to diagnose, where the item data comes from, and what goes into the prompt."
      >
        <Subsection title="Run and metrics" aside={<Bone control w={72} />}>
          <Bone block w="100%" h={H.run} />
        </Subsection>
        <Subsection
          title="Input mapping"
          description="The item field that the analyzer reads for each part of the prompt."
        >
          <Bone block w="100%" h={H.mapping} />
        </Subsection>
        <Subsection
          title="Prompt contents"
          description="What the analyzer sends with each target. Prompt preview shows the exact messages."
        >
          <Bone block w="100%" h={H.contents} />
        </Subsection>
        <Subsection title="Instructions" description="Optional. Added to the prompt of every target.">
          <Bone block w="100%" h={H.instructions} />
        </Subsection>
      </ReportSection>
      <ReportSection
        id="analysis-targets-skeleton"
        title="Targets"
        description="Failed item–metric targets. The limit applies to the most severe. Task and metric errors are never analyzed. Check up to 3 targets to test them together."
      >
        <Bone block w="100%" h={H.targets} />
      </ReportSection>
    </SkeletonFrame>
  );
}
