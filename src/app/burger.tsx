/** Decorative artwork. Separate joints keep the wave independent of the body. */
export function Burger() {
  return (
    <svg className="burger" viewBox="0 0 390 284" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id="bun" x2="0" y2="1">
          <stop stopColor="#ffb043" />
          <stop offset="1" stopColor="#ffda80" />
        </linearGradient>
        <pattern id="crumb" patternUnits="userSpaceOnUse" width="4" height="4">
          <circle cx="1" cy="1" r=".8" fill="#a03800" opacity=".3" />
        </pattern>
        <path id="glint" d="M0-22Q2-3 17 0Q2 2 0 22Q-2 2-17 0Q-2-3 0-22" />
      </defs>
      <ellipse
        className="bun-shadow"
        cx="195"
        cy="262"
        rx="111"
        ry="6"
        fill="#c35a12"
        opacity=".27"
      />
      <g fill="#fa510d">
        <use href="#glint" x="84" y="67" className="wink" />
        <use href="#glint" transform="translate(63 88) scale(.48)" />
        <use href="#glint" x="328" y="188" className="wink" />
        <use href="#glint" transform="translate(349 169) scale(.45)" />
      </g>
      <g stroke="#46200f" strokeLinejoin="round" strokeLinecap="round" strokeWidth="3.6">
        <path
          stroke="#eb6418"
          strokeWidth="3"
          d="M264 55l14-19m-5 27 17-9M61 213q-15 2-24 17m26-27q-12 0-20 6m275 6q-8 22-35 25"
        />
        <g className="bun-body">
          <path
            strokeWidth="13"
            d="M161 183q-8 56-48 29m105-15q7 50 59 18M120 120q-34-16-48 25m193-8q48 19 46-32"
          />
          <g fill="#fff7df">
            <path d="M91 141q8 13-6 15l-30-9c-9-5-2-17 5-16z" />
            <path d="M56 145q-21 2-19 18c1 8 10 11 13 6-3 12 9 16 15 9 4 10 18 7 18-5 12 3 16-11 2-19z" />
            <path d="M50 169l2-8m13 17 1-13m17 8q-13-8-5-12" strokeWidth="2.5" />
          </g>
          <g className="bun-wave" fill="#fff7df">
            <path d="M293 104c-5-9-10-18-17-23-9-7 0-21 15-10l6 6-3-29c-1-15 14-16 16-2l4 22 11-25c6-12 19-5 14 7l-9 25c14 0 15 12 8 18l-12 14z" />
            <path
              d="M330 75l-9 4c-9 6-3 15 4 13l13-4m-22-12c-8-9-23 3-16 11l10 8m-13-18q12 3 9 18"
              strokeWidth="2.8"
            />
            <rect x="289" y="101" width="41" height="13" rx="6.5" />
          </g>
          <g fill="#ff591a">
            <path d="M115 199q12 2 8 15c-4 9-9 17-7 26 2 11-7 17-22 11-21-9-41-33-34-49 7-15 28-10 39 1z" />
            <path d="M266 206q7-25 23-24c21 2 21 32-2 57-11 13-20 15-28 6l-14-18c-5-7-3-14 6-17z" />
          </g>
          <g fill="#fff7df">
            <path d="M70 193c-17 10 17 50 45 50 0 14-15 14-29 6-30-17-44-52-16-56zM104 201l-6 10m-5-13-7 8m25 13 11-20q4-8 12 0l-11 24q-7 7-12-4z" />
            <path d="M290 182c21 17-18 62-32 60 8 23 40-7 47-34 4-14-2-26-15-26zM264 208l9 3m-4-12 8 4m-34 7c6-5 11 5 17 13 6 8-3 15-8 10l-14-15q-3-5 5-8z" />
          </g>
          <g transform="rotate(-7 190 127)">
            <path fill="#ffab41" d="M111 163h159l-3 18q-3 20-32 22-55 4-103-2-25-4-21-38z" />
            <path
              fill="#a33814"
              d="M111 139l155-1q17 13 3 29c-8 11-29 4-46 9-29 6-49 0-77 0-30 0-55-5-35-37z"
            />
            <path stroke="#eb672b" strokeWidth="4" d="M120 162l6 3m50 0 9 1m16-3 4 2m49-3 6-1" />
            <path fill="#ffda29" d="M104 133l171-1 4 14-44 30-29-24-38 1-22 14-42-21z" />
            <path fill="#fa4812" d="M110 115h158q21 25-4 28-72 6-146 0-23-5-8-28z" />
            <path
              fill="#87b939"
              d="M113 105q-29 8-15 24 7 7 23-3 16 21 36 3 18 21 40 2 14 19 37-1 16 17 29-2 22 9 20-7 0-10-16-15z"
            />
            <path
              fill="url(#bun)"
              d="M101 102c2-42 39-67 88-67 49 0 86 25 87 68 1 16-7 18-25 18H122q-23 0-21-19z"
            />
            <path
              stroke="none"
              fill="url(#crumb)"
              d="M106 101q4-39 47-55-45 36-24 72h-9q-16 0-14-17m143 17q17-21-12-66 34 19 37 49 0 20-25 17"
            />
            <path
              stroke="#ffefa8"
              strokeWidth="5"
              d="M137 63l5-4m13-9 6 1m35-6 6 2m-28 10 5-3m38 3 5 4m17 4 3 3m-118 9 3-3"
            />
            <g fill="#401909" stroke="none">
              <g className="bun-eyes">
                <ellipse cx="153" cy="85" rx="7" ry="12" />
                <ellipse cx="208" cy="85" rx="7" ry="12" />
                <path fill="#fffbee" d="M145 82l7 3-7 3m55-6 7 3-7 3" />
              </g>
              <ellipse cx="180" cy="90" rx="8" ry="5" />
              <path d="M159 98q18 9 42-2c-5 27-38 27-42 2" />
              <path fill="#ff7149" d="M169 111q10-8 21 0-9 9-21 0" />
              <g fill="#ff844b">
                <ellipse cx="132" cy="99" rx="11" ry="6" />
                <ellipse cx="229" cy="99" rx="11" ry="6" />
              </g>
            </g>
            <path
              strokeWidth="2.6"
              d="M141 71q6-6 12-5m55 0q7 0 11 5m-64 31q0-5 7-6m36-1q6 0 7 5"
            />
          </g>
        </g>
      </g>
    </svg>
  );
}
