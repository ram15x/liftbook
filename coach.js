// Coach personas. Each persona is an original character: a name, a voice for the prompt and an avatar.
// Adding another coach later = add one entry to PERSONAS (and draw its avatar).

const SKIN = '#c68b5e', SKIN_D = '#a8704a', HAIR = '#1b1512', ACC = '#ff6a2b', TANK = '#232a38';

function ramAvatar(mood = 'idle') {
  const mouth = {
    idle: '<path d="M84 128 Q100 138 116 128" fill="none" stroke="#3a1f14" stroke-width="3.5" stroke-linecap="round"/>',
    talk: '<ellipse class="mouth-talk" cx="100" cy="130" rx="9" ry="6" fill="#3a1f14"/><path d="M92 128 Q100 131 108 128" fill="#fff" opacity=".9"/>',
    think: '<path d="M88 131 L112 129" fill="none" stroke="#3a1f14" stroke-width="3.5" stroke-linecap="round"/>',
  }[mood] || '';
  const brow = mood === 'think' ? '<path d="M66 82 L88 86 M112 86 L134 80" stroke="#1b1512" stroke-width="6" stroke-linecap="round"/>' : '<path d="M66 84 L88 82 M112 82 L134 84" stroke="#1b1512" stroke-width="6" stroke-linecap="round"/>';
  return `<svg class="avatar ${mood}" viewBox="0 0 200 200" role="img" aria-label="Ram, your coach" xmlns="http://www.w3.org/2000/svg">
  <ellipse cx="100" cy="190" rx="70" ry="8" fill="#000" opacity=".25"/>
  <path d="M18 200 Q22 156 70 150 L130 150 Q178 156 182 200 Z" fill="${TANK}"/>
  <path d="M18 200 Q20 168 52 156 L60 200 Z M182 200 Q180 168 148 156 L140 200 Z" fill="${SKIN}"/>
  <path d="M82 150 Q100 170 118 150 L130 150 Q100 184 70 150 Z" fill="${SKIN_D}" opacity=".5"/>
  <circle cx="100" cy="176" r="11" fill="none" stroke="${ACC}" stroke-width="4"/><rect x="88" y="174" width="24" height="4" rx="2" fill="${ACC}"/>
  <rect x="86" y="128" width="28" height="30" rx="10" fill="${SKIN_D}"/>
  <ellipse cx="54" cy="104" rx="9" ry="14" fill="${SKIN_D}"/><ellipse cx="146" cy="104" rx="9" ry="14" fill="${SKIN_D}"/>
  <path d="M58 96 Q58 46 100 44 Q142 46 142 96 L142 112 Q142 148 100 152 Q58 148 58 112 Z" fill="${SKIN}"/>
  <path d="M58 100 Q60 74 74 66 Q100 72 126 66 Q140 74 142 100 Q132 84 100 84 Q68 84 58 100 Z" fill="${HAIR}"/>
  <path d="M60 70 Q72 38 104 40 Q138 42 142 72 Q118 54 60 70 Z" fill="${HAIR}"/>
  <rect x="56" y="70" width="88" height="11" rx="5" fill="${ACC}"/>
  <path d="M68 118 Q70 152 100 152 Q130 152 132 118 Q122 134 100 134 Q78 134 68 118 Z" fill="${HAIR}" opacity=".92"/>
  <g class="eyes"><ellipse cx="80" cy="102" rx="6.5" ry="7.5" fill="#fff"/><ellipse cx="120" cy="102" rx="6.5" ry="7.5" fill="#fff"/>
  <circle cx="81" cy="103" r="4" fill="#1b1512"/><circle cx="121" cy="103" r="4" fill="#1b1512"/><circle cx="82.5" cy="101.5" r="1.3" fill="#fff"/><circle cx="122.5" cy="101.5" r="1.3" fill="#fff"/></g>
  ${brow}
  <path d="M100 106 Q96 116 102 118" fill="none" stroke="${SKIN_D}" stroke-width="3" stroke-linecap="round"/>
  ${mouth}
</svg>`;
}

export const PERSONAS = [
  {
    id: 'ram', name: 'Ram', tag: 'Straight-talking lifting coach',
    voice: 'Speak like a no-nonsense but friendly gym coach: short plain sentences, a little dry humour, no hype and no empty praise. Never insult the person or their body. If they did well, say so in one line and move on.',
    avatar: ramAvatar,
  },
];
export const persona = (id) => PERSONAS.find((p) => p.id === id) || PERSONAS[0];
