import React from 'react';
import { Clock } from 'lucide-react';
import { formatMinutes } from '../model/clipMath.mjs';

// What a run will take, with a clock icon. `variant` is 'time' (the estimate: `minutes`
// is the total, `passes` the number of parts, `gpuLabel` the card ("RTX 3060" or "12 GB
// card"), `partSeconds` the video length of one part, clipMath.partSeconds), 'install'
// (the models are not on this PC) or 'empty' (no clip yet).
export default function RunEstimate({ variant = 'time', minutes, passes = 1, gpuLabel, partSeconds, t }) {
  const parts = Math.max(1, Math.round(passes));
  const time = (min) => {
    const f = formatMinutes(min);
    return f.key === 'time.aboutMinutes'
      ? t(f.key, 'about {{min}} min', f.params)
      : t(f.key, 'about {{h}} h {{min}} min', f.params);
  };
  let text;
  if (variant === 'empty') text = t('estimate.empty', 'The estimate shows once a clip is in.');
  else if (variant === 'install') text = t('estimate.install', 'Install the SimpliJutsu models to run on this PC.');
  else if (parts === 1) {
    text = t('estimate.one', 'Made in one part, {{time}} on your {{gpu}}', { time: time(minutes), gpu: gpuLabel });
  } else {
    text = t('estimate.many', 'Made in {{count}} parts of about {{seconds}} s of video each, {{time}} per part on your {{gpu}}', {
      count: parts,
      seconds: partSeconds,
      time: time(minutes / parts),
      gpu: gpuLabel,
    });
  }
  return (
    <p className="sj-estimate">
      <Clock size={13} aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}
