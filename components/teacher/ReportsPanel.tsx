import React from 'react';
import { FileSpreadsheet, Printer } from 'lucide-react';
import { HUB_BUTTON, HUB_PRIMARY, HubCard } from './hubUi';

/** Reports to keep or hand on: two spreadsheets and a printable class report. */
const ReportsPanel: React.FC<{
  moderated: number;
  answers: number;
  onClassCsv: () => void;
  onAnswersCsv: () => void;
  onPrint: () => void;
}> = ({ moderated, answers, onClassCsv, onAnswersCsv, onPrint }) => (
  <div className="space-y-5">
    <p className="text-sm text-secondary max-w-2xl">
      Every report uses your mark wherever you moderated one, and says so. You have moderated{' '}
      {moderated} of {answers} latest answers; the rest carry the AI marker’s mark.
    </p>
    <HubCard
      title="Printable class report"
      note="Summary, students who need attention, assignments, syllabus coverage, common weaknesses and command verbs. Print it, or choose Save as PDF in the print dialogue."
    >
      <button type="button" className={HUB_PRIMARY} onClick={onPrint}>
        <Printer className="w-3.5 h-3.5" aria-hidden="true" />
        Open the class report
      </button>
    </HubCard>
    <HubCard
      title="Spreadsheets"
      note="CSV files that open in Excel, Numbers or Google Sheets, for your markbook."
    >
      <div className="flex flex-wrap gap-2">
        <button type="button" className={HUB_BUTTON} onClick={onClassCsv}>
          <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
          Class results, one row per student
        </button>
        <button type="button" className={HUB_BUTTON} onClick={onAnswersCsv}>
          <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
          Every marked answer
        </button>
      </div>
    </HubCard>
  </div>
);

export default ReportsPanel;
