import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { MotionPreferences } from './MotionPreferences';
import { openWorkspace } from './workspaceLock';
import './styles.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);

function notice(title: string, message: string) {
  root.render(<main className="studyPage" role="alert">
    <h1>{title}</h1>
    <p>{message}</p>
    <button className="btn" onClick={() => window.location.reload()}>Try again</button>
  </main>);
}

void openWorkspace(
  () => root.render(<React.StrictMode><MotionPreferences><App /></MotionPreferences></React.StrictMode>),
  () => notice('SortBoard is open in another tab',
    'Finish your work and close the other tab before trying again. Only one tab can use this browser workspace at a time.')
).catch(() => notice('Could not open this workspace', 'Check that your browser allows local storage for this site.'));
