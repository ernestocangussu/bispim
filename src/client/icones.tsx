/**
 * Ícones do Iconoir 7.12.2 (https://iconoir.com), estilo "regular", só os que o app usa.
 * O traço comum do Iconoir (1,5, pontas e junções redondas, sem preenchimento, `currentColor`) fica
 * no `<svg>` do `Icone`; um desenho só repete um atributo quando o original difere desse padrão.
 *
 * @license
 * MIT License
 *
 * Copyright (c) 2021 Luca Burgio
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import type { ReactNode } from 'react';
import type { TipoLugar } from '../shared/ponto-osm';
import type { TipoReserva } from '../shared/reserva';
import { textos } from '../shared/textos';

/** Pontas e junções retas, para os poucos desenhos do Iconoir que não as arredondam. */
const RETO = { strokeLinecap: 'butt', strokeLinejoin: 'miter' } as const;

/** Chave: nome usado pelas telas (não muda). Comentário: nome do ícone no Iconoir. */
const DESENHOS = {
  // nav-arrow-down
  'chevron-down': <path d="M6 9L12 15L18 9" />,
  // nav-arrow-up
  'chevron-up': <path d="M6 15L12 9L18 15" />,
  // nav-arrow-left
  'chevron-left': <path d="M15 6L9 12L15 18" />,
  // nav-arrow-right
  'chevron-right': <path d="M9 6L15 12L9 18" />,
  // arrow-right
  'arrow-right': <path d="M3 12L21 12M21 12L12.5 3.5M21 12L12.5 20.5" />,
  // plus
  plus: <path d="M6 12H12M18 12H12M12 12V6M12 12V18" />,
  // xmark
  x: (
    <path d="M6.75827 17.2426L12.0009 12M17.2435 6.75736L12.0009 12M12.0009 12L6.75827 6.75736M12.0009 12L17.2435 17.2426" />
  ),
  // more-horiz
  ellipsis: (
    <>
      <path
        d="M20 12.5C20.2761 12.5 20.5 12.2761 20.5 12C20.5 11.7239 20.2761 11.5 20 11.5C19.7239 11.5 19.5 11.7239 19.5 12C19.5 12.2761 19.7239 12.5 20 12.5Z"
        fill="currentColor"
      />
      <path
        d="M12 12.5C12.2761 12.5 12.5 12.2761 12.5 12C12.5 11.7239 12.2761 11.5 12 11.5C11.7239 11.5 11.5 11.7239 11.5 12C11.5 12.2761 11.7239 12.5 12 12.5Z"
        fill="currentColor"
      />
      <path
        d="M4 12.5C4.27614 12.5 4.5 12.2761 4.5 12C4.5 11.7239 4.27614 11.5 4 11.5C3.72386 11.5 3.5 11.7239 3.5 12C3.5 12.2761 3.72386 12.5 4 12.5Z"
        fill="currentColor"
      />
    </>
  ),
  // desenho próprio (o Iconoir não tem a alça de seis pontos)
  alca: <path d="M9 6H9.01M15 6H15.01M9 12H9.01M15 12H15.01M9 18H9.01M15 18H15.01" strokeWidth="2.5" />,
  // copy
  copy: (
    <>
      <path d="M19.4 20H9.6C9.26863 20 9 19.7314 9 19.4V9.6C9 9.26863 9.26863 9 9.6 9H19.4C19.7314 9 20 9.26863 20 9.6V19.4C20 19.7314 19.7314 20 19.4 20Z" />
      <path d="M15 9V4.6C15 4.26863 14.7314 4 14.4 4H4.6C4.26863 4 4 4.26863 4 4.6V14.4C4 14.7314 4.26863 15 4.6 15H9" />
    </>
  ),
  // share-ios
  'share-ios': (
    <>
      <path d="M20 13V19C20 20.1046 19.1046 21 18 21H6C4.89543 21 4 20.1046 4 19V13" />
      <path d="M12 15V3M12 3L8.5 6.5M12 3L15.5 6.5" />
    </>
  ),
  // crown
  crown: <path d="M19.2 17L21 7L14.7 10L12 7L9.3 10L3 7L4.8 17H19.2Z" />,
  // edit-pencil
  pencil: (
    <path d="M14.3632 5.65156L15.8431 4.17157C16.6242 3.39052 17.8905 3.39052 18.6716 4.17157L20.0858 5.58579C20.8668 6.36683 20.8668 7.63316 20.0858 8.41421L18.6058 9.8942M14.3632 5.65156L4.74749 15.2672C4.41542 15.5993 4.21079 16.0376 4.16947 16.5054L3.92738 19.2459C3.87261 19.8659 4.39148 20.3848 5.0115 20.33L7.75191 20.0879C8.21972 20.0466 8.65806 19.8419 8.99013 19.5099L18.6058 9.8942M14.3632 5.65156L18.6058 9.8942" />
  ),
  // trash
  'trash-2': (
    <>
      <path d="M20 9L18.005 20.3463C17.8369 21.3026 17.0062 22 16.0353 22H7.96474C6.99379 22 6.1631 21.3026 5.99496 20.3463L4 9" />
      <path d="M21 6L15.375 6M3 6L8.625 6M8.625 6V4C8.625 2.89543 9.52043 2 10.625 2H13.375C14.4796 2 15.375 2.89543 15.375 4V6M8.625 6L15.375 6" />
    </>
  ),
  // group
  users: (
    <>
      <path d="M1 20V19C1 15.134 4.13401 12 8 12V12C11.866 12 15 15.134 15 19V20" strokeLinejoin="miter" />
      <path d="M13 14V14C13 11.2386 15.2386 9 18 9V9C20.7614 9 23 11.2386 23 14V14.5" strokeLinejoin="miter" />
      <path d="M8 12C10.2091 12 12 10.2091 12 8C12 5.79086 10.2091 4 8 4C5.79086 4 4 5.79086 4 8C4 10.2091 5.79086 12 8 12Z" />
      <path d="M18 9C19.6569 9 21 7.65685 21 6C21 4.34315 19.6569 3 18 3C16.3431 3 15 4.34315 15 6C15 7.65685 16.3431 9 18 9Z" />
    </>
  ),
  // path-arrow
  route: (
    <>
      <path d="M18 16.5V3M18 3L21.5 6.5M18 3L14.5 6.5" />
      <path d="M18 16.5C18 18.433 16.433 20 14.5 20C12.567 20 11 18.433 11 16.5V7.5" />
      <path d="M11 7.5C11 5.567 9.433 4 7.5 4C5.567 4 4 5.567 4 7.5V19.5" />
    </>
  ),
  // clipboard-check
  tickets: (
    <>
      <path d="M8.5 4H6C4.89543 4 4 4.89543 4 6V20C4 21.1046 4.89543 22 6 22H12" strokeLinejoin="miter" />
      <path d="M15.5 4H18C19.1046 4 20 4.89543 20 6V15" strokeLinejoin="miter" />
      <path
        d="M8 6.4V4.5C8 4.22386 8.22386 4 8.5 4C8.77614 4 9.00422 3.77604 9.05152 3.50398C9.19968 2.65171 9.77399 1 12 1C14.226 1 14.8003 2.65171 14.9485 3.50398C14.9958 3.77604 15.2239 4 15.5 4C15.7761 4 16 4.22386 16 4.5V6.4C16 6.73137 15.7314 7 15.4 7H8.6C8.26863 7 8 6.73137 8 6.4Z"
        strokeLinejoin="miter"
      />
      <path d="M15.5 20.5L17.5 22.5L22.5 17.5" />
    </>
  ),
  // log-out
  'log-out': (
    <>
      <path d="M12 12H19M19 12L16 15M19 12L16 9" />
      <path d="M19 6V5C19 3.89543 18.1046 3 17 3H7C5.89543 3 5 3.89543 5 5V19C5 20.1046 5.89543 21 7 21H17C18.1046 21 19 20.1046 19 19V18" />
    </>
  ),
  // check
  check: <path d="M5 13L9 17L19 7" />,
  // check-circle
  'check-circle': (
    <>
      <path d="M7 12.5L10 15.5L17 8.5" />
      <path d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z" />
    </>
  ),
  // warning-circle
  'circle-alert': (
    <>
      <path d="M12 7L12 13" />
      <path d="M12 17.01L12.01 16.9989" />
      <path d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z" />
    </>
  ),
  // attachment
  paperclip: (
    <path d="M21.4383 11.6622L12.2483 20.8522C11.1225 21.9781 9.59552 22.6106 8.00334 22.6106C6.41115 22.6106 4.88418 21.9781 3.75834 20.8522C2.63249 19.7264 2 18.1994 2 16.6072C2 15.015 2.63249 13.4881 3.75834 12.3622L12.9483 3.17222C13.6989 2.42166 14.7169 2 15.7783 2C16.8398 2 17.8578 2.42166 18.6083 3.17222C19.3589 3.92279 19.7806 4.94077 19.7806 6.00222C19.7806 7.06368 19.3589 8.08166 18.6083 8.83222L9.40834 18.0222C9.03306 18.3975 8.52406 18.6083 7.99334 18.6083C7.46261 18.6083 6.95362 18.3975 6.57834 18.0222C6.20306 17.6469 5.99222 17.138 5.99222 16.6072C5.99222 16.0765 6.20306 15.5675 6.57834 15.1922L15.0683 6.71222" />
  ),
  // airplane
  plane: (
    <path d="M10.5 4.5V9.16745C10.5 9.37433 10.3934 9.56661 10.218 9.67625L2.782 14.3237C2.60657 14.4334 2.5 14.6257 2.5 14.8325V15.7315C2.5 16.1219 2.86683 16.4083 3.24552 16.3136L9.75448 14.6864C10.1332 14.5917 10.5 14.8781 10.5 15.2685V18.2277C10.5 18.4008 10.4253 18.5654 10.2951 18.6793L8.13481 20.5695C7.6765 20.9706 8.03808 21.7204 8.63724 21.6114L11.8927 21.0195C11.9636 21.0066 12.0364 21.0066 12.1073 21.0195L15.3628 21.6114C15.9619 21.7204 16.3235 20.9706 15.8652 20.5695L13.7049 18.6793C13.5747 18.5654 13.5 18.4008 13.5 18.2277V15.2685C13.5 14.8781 13.8668 14.5917 14.2455 14.6864L20.7545 16.3136C21.1332 16.4083 21.5 16.1219 21.5 15.7315V14.8325C21.5 14.6257 21.3934 14.4334 21.218 14.3237L13.782 9.67625C13.6066 9.56661 13.5 9.37433 13.5 9.16745V4.5C13.5 3.67157 12.8284 3 12 3C11.1716 3 10.5 3.67157 10.5 4.5Z" />
  ),
  // train
  'train-front': (
    <>
      <path d="M9.6087 7H14.3913C15.832 7 17 8.16795 17 9.6087C17 9.82481 16.8248 10 16.6087 10H7.3913C7.17519 10 7 9.82481 7 9.6087C7 8.16795 8.16795 7 9.6087 7Z" />
      <path d="M9 3H15C18.3137 3 21 5.68629 21 9V13C21 16.3137 18.3137 19 15 19H9C5.68629 19 3 16.3137 3 13V9C3 5.68629 5.68629 3 9 3Z" />
      <path d="M16 15.01L16.01 14.9989" />
      <path d="M8 15.01L8.01 14.9989" />
      <path d="M10.5 19L8.5 21.5" />
      <path d="M13.5 19L15.5 21.5" />
      <path d="M16.5 19L18.5 21.5" />
      <path d="M7.5 19L5.5 21.5" />
    </>
  ),
  // bus
  bus: (
    <>
      <path d="M7 16.01L7.01 15.9989" />
      <path d="M17 16.01L17.01 15.9989" />
      <path d="M3 12H21V19C21 19.5523 20.5523 20 20 20H4C3.44772 20 3 19.5523 3 19V12Z" />
      <path d="M21 8V6C21 3.79086 19.2091 2 17 2H7C4.79086 2 3 3.79086 3 6V8" />
      <path d="M7 8L17 8" />
      <path
        d="M4.5 20V21.9C4.5 22.2314 4.76863 22.5 5.1 22.5H7.9C8.23137 22.5 8.5 22.2314 8.5 21.9V20"
        strokeLinejoin="miter"
      />
      <path
        d="M15.5 20V21.9C15.5 22.2314 15.7686 22.5 16.1 22.5H18.9C19.2314 22.5 19.5 22.2314 19.5 21.9V20"
        strokeLinejoin="miter"
      />
    </>
  ),
  // car
  car: (
    <>
      <path d="M8 10L16 10" />
      <path d="M7 14L8 14" />
      <path d="M16 14L17 14" />
      <path
        d="M3 18V11.4105C3 11.1397 3.05502 10.8716 3.16171 10.6227L5.4805 5.21216C5.79566 4.47679 6.51874 4 7.31879 4H16.6812C17.4813 4 18.2043 4.47679 18.5195 5.21216L20.8383 10.6227C20.945 10.8716 21 11.1397 21 11.4105V18M3 18V20.4C3 20.7314 3.26863 21 3.6 21H6.4C6.73137 21 7 20.7314 7 20.4V18M3 18H7M21 18V20.4C21 20.7314 20.7314 21 20.4 21H17.6C17.2686 21 17 20.7314 17 20.4V18M21 18H17M7 18H17"
        {...RETO}
      />
    </>
  ),
  // half-moon
  'bed-double': (
    <path d="M3 11.5066C3 16.7497 7.25034 21 12.4934 21C16.2209 21 19.4466 18.8518 21 15.7259C12.4934 15.7259 8.27411 11.5066 8.27411 3C5.14821 4.55344 3 7.77915 3 11.5066Z" />
  ),
  // calendar
  ticket: (
    <>
      <path d="M15 4V2M15 4V6M15 4H10.5M3 10V19C3 20.1046 3.89543 21 5 21H19C20.1046 21 21 20.1046 21 19V10H3Z" />
      <path d="M3 10V6C3 4.89543 3.89543 4 5 4H7" />
      <path d="M7 2V6" />
      <path d="M21 10V6C21 4.89543 20.1046 4 19 4H18.5" />
    </>
  ),
  // bank
  landmark: (
    <>
      <path d="M3 9.5L12 4L21 9.5" />
      <path d="M5 20H19" />
      <path d="M10 9L14 9" />
      <path d="M6 17L6 12" />
      <path d="M10 17L10 12" />
      <path d="M14 17L14 12" />
      <path d="M18 17L18 12" />
    </>
  ),
  // cutlery
  utensils: (
    <>
      <path d="M6 20H9M12 20H9M9 20V15" />
      <path d="M17 20V12C17 12 19.5 11 19.5 9C19.5 7.24264 19.5 4.5 19.5 4.5" />
      <path d="M17 8.5V4.5" />
      <path d="M4.49999 11C5.49991 13.1281 8.99999 15 8.99999 15C8.99999 15 12.5001 13.1281 13.5 11C14.5795 8.70257 13.5 4.5 13.5 4.5L4.49999 4.5C4.49999 4.5 3.42047 8.70257 4.49999 11Z" />
    </>
  ),
  // walking
  walking: (
    <>
      <path d="M12.4409 9.12717L11.0322 14.7618L15.9626 21.1008" />
      <path d="M10.3278 18.2835L8.21484 21.1008" />
      <path d="M8.21484 13.3532C8.21484 9.40889 11.0323 9.12714 12.4409 9.12717L13.8494 9.12714C14.0842 10.301 15.1172 12.7897 17.3711 13.3531" />
      <path d="M13 7C14.1046 7 15 6.10457 15 5C15 3.89543 14.1046 3 13 3C11.8954 3 11 3.89543 11 5C11 6.10457 11.8954 7 13 7Z" />
    </>
  ),
  // star
  star: (
    <path d="M8.58737 8.23597L11.1849 3.00376C11.5183 2.33208 12.4817 2.33208 12.8151 3.00376L15.4126 8.23597L21.2215 9.08017C21.9668 9.18848 22.2638 10.0994 21.7243 10.6219L17.5217 14.6918L18.5135 20.4414C18.6409 21.1798 17.8614 21.7428 17.1945 21.3941L12 18.678L6.80547 21.3941C6.1386 21.7428 5.35909 21.1798 5.48645 20.4414L6.47825 14.6918L2.27575 10.6219C1.73617 10.0994 2.03322 9.18848 2.77852 9.08017L8.58737 8.23597Z" />
  ),
  // page
  'file-text': (
    <>
      <path d="M4 21.4V2.6C4 2.26863 4.26863 2 4.6 2H16.2515C16.4106 2 16.5632 2.06321 16.6757 2.17574L19.8243 5.32426C19.9368 5.43679 20 5.5894 20 5.74853V21.4C20 21.7314 19.7314 22 19.4 22H4.6C4.26863 22 4 21.7314 4 21.4Z" />
      <path d="M8 10L16 10" />
      <path d="M8 18L16 18" />
      <path d="M8 14L12 14" />
      <path d="M16 2V5.4C16 5.73137 16.2686 6 16.6 6H20" />
    </>
  ),
  // home
  house: (
    <>
      <path d="M2 8L11.7317 3.13416C11.9006 3.04971 12.0994 3.0497 12.2683 3.13416L22 8" />
      <path d="M20 11V19C20 20.1046 19.1046 21 18 21H6C4.89543 21 4 20.1046 4 19V11" />
    </>
  ),
  // view-grid
  grade: (
    <>
      <path
        d="M14 20.4V14.6C14 14.2686 14.2686 14 14.6 14H20.4C20.7314 14 21 14.2686 21 14.6V20.4C21 20.7314 20.7314 21 20.4 21H14.6C14.2686 21 14 20.7314 14 20.4Z"
        {...RETO}
      />
      <path
        d="M3 20.4V14.6C3 14.2686 3.26863 14 3.6 14H9.4C9.73137 14 10 14.2686 10 14.6V20.4C10 20.7314 9.73137 21 9.4 21H3.6C3.26863 21 3 20.7314 3 20.4Z"
        {...RETO}
      />
      <path
        d="M14 9.4V3.6C14 3.26863 14.2686 3 14.6 3H20.4C20.7314 3 21 3.26863 21 3.6V9.4C21 9.73137 20.7314 10 20.4 10H14.6C14.2686 10 14 9.73137 14 9.4Z"
        {...RETO}
      />
      <path
        d="M3 9.4V3.6C3 3.26863 3.26863 3 3.6 3H9.4C9.73137 3 10 3.26863 10 3.6V9.4C10 9.73137 9.73137 10 9.4 10H3.6C3.26863 10 3 9.73137 3 9.4Z"
        {...RETO}
      />
    </>
  ),
  // menu
  menu: (
    <>
      <path d="M3 5H21" />
      <path d="M3 12H21" />
      <path d="M3 19H21" />
    </>
  ),
  // map-pin
  'map-pin': (
    <>
      <path
        d="M20 10C20 14.4183 12 22 12 22C12 22 4 14.4183 4 10C4 5.58172 7.58172 2 12 2C16.4183 2 20 5.58172 20 10Z"
        {...RETO}
      />
      <path
        d="M12 11C12.5523 11 13 10.5523 13 10C13 9.44772 12.5523 9 12 9C11.4477 9 11 9.44772 11 10C11 10.5523 11.4477 11 12 11Z"
        fill="currentColor"
      />
    </>
  ),
  // navigator
  navigation: (
    <>
      <circle cx="12" cy="12" r="10" {...RETO} />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M17.8733 15.4753C18.3338 16.345 17.4362 17.3064 16.537 16.9067L11.9994 14.89L7.46178 16.9067C6.56256 17.3064 5.66499 16.345 6.12541 15.4753L11.0838 6.1095C11.4729 5.37447 12.5259 5.37448 12.915 6.1095L17.8733 15.4753Z"
        {...RETO}
      />
    </>
  ),
  // phone
  phone: (
    <path d="M18.1182 14.702L14 15.5C11.2183 14.1038 9.5 12.5 8.5 10L9.26995 5.8699L7.81452 2L4.0636 2C2.93605 2 2.04814 2.93178 2.21654 4.04668C2.63695 6.83 3.87653 11.8765 7.5 15.5C11.3052 19.3052 16.7857 20.9564 19.802 21.6127C20.9668 21.8662 22 20.9575 22 19.7655L22 16.1812L18.1182 14.702Z" />
  ),
  // user-plus
  'user-plus': (
    <>
      <path d="M17 10H20M23 10H20M20 10V7M20 10V13" />
      <path d="M1 20V19C1 15.134 4.13401 12 8 12V12C11.866 12 15 15.134 15 19V20" />
      <path d="M8 12C10.2091 12 12 10.2091 12 8C12 5.79086 10.2091 4 8 4C5.79086 4 4 5.79086 4 8C4 10.2091 5.79086 12 8 12Z" />
    </>
  ),
  // coffee-cup
  'coffee-cup': (
    <>
      <path d="M17 11.6V15C17 18.3137 14.3137 21 11 21H9C5.68629 21 3 18.3137 3 15V11.6C3 11.2686 3.26863 11 3.6 11H16.4C16.7314 11 17 11.2686 17 11.6Z" />
      <path d="M12 9C12 8 12.7143 7 14.1429 7V7C15.7208 7 17 5.72081 17 4.14286V3.5" />
      <path d="M8 9V8.5C8 6.84315 9.34315 5.5 11 5.5V5.5C12.1046 5.5 13 4.60457 13 3.5V3" />
      <path d="M16 11H18.5C19.8807 11 21 12.1193 21 13.5C21 14.8807 19.8807 16 18.5 16H17" />
    </>
  ),
  // shopping-bag
  'shopping-bag': (
    <>
      <path d="M19.2609 9.69589L20.6455 18.6959C20.8319 19.9074 19.8945 21 18.6688 21H5.33122C4.10545 21 3.16809 19.9074 3.35448 18.6959L4.73909 9.69589C4.8892 8.72022 5.7287 8 6.71584 8H17.2842C18.2713 8 19.1108 8.72022 19.2609 9.69589Z" />
      <path d="M14 5C14 3.89543 13.1046 3 12 3C10.8954 3 10 3.89543 10 5" />
    </>
  ),
  // tree
  tree: (
    <>
      <path d="M12 22L12 14M12 10L12 14M12 14L16 12" />
      <path d="M17 7C17 4.23858 14.7614 2 12 2C9.23858 2 7 4.23858 7 7" />
      <path d="M12 18H7.5C4.46243 18 2 15.5376 2 12.5C2 9.46243 4.46243 7 7.5 7H9" />
      <path d="M12 18H16.5C19.5376 18 22 15.5376 22 12.5C22 9.63102 19.8033 7.27508 17 7.02246" />
    </>
  ),
  // camera
  camera: (
    <>
      <path d="M2 19V9C2 7.89543 2.89543 7 4 7H4.5C5.12951 7 5.72229 6.70361 6.1 6.2L8.32 3.24C8.43331 3.08892 8.61115 3 8.8 3H15.2C15.3889 3 15.5667 3.08892 15.68 3.24L17.9 6.2C18.2777 6.70361 18.8705 7 19.5 7H20C21.1046 7 22 7.89543 22 9V19C22 20.1046 21.1046 21 20 21H4C2.89543 21 2 20.1046 2 19Z" />
      <path d="M12 17C14.2091 17 16 15.2091 16 13C16 10.7909 14.2091 9 12 9C9.79086 9 8 10.7909 8 13C8 15.2091 9.79086 17 12 17Z" />
    </>
  ),
  // wallet
  wallet: (
    <>
      <path d="M19 20H5C3.89543 20 3 19.1046 3 18V9C3 7.89543 3.89543 7 5 7H19C20.1046 7 21 7.89543 21 9V18C21 19.1046 20.1046 20 19 20Z" />
      <path
        d="M16.5 14C16.2239 14 16 13.7761 16 13.5C16 13.2239 16.2239 13 16.5 13C16.7761 13 17 13.2239 17 13.5C17 13.7761 16.7761 14 16.5 14Z"
        fill="currentColor"
      />
      <path d="M18 7V5.60322C18 4.28916 16.7544 3.33217 15.4847 3.67075L4.48467 6.60409C3.60917 6.83756 3 7.63046 3 8.53656V9" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type NomeIcone = keyof typeof DESENHOS;

/** Enfeite ao lado de um texto, ou dentro de um botão com `aria-label`: o leitor de tela o ignora. */
export function Icone({ nome, className = '' }: { nome: NomeIcone; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`icone ${className}`}
    >
      {DESENHOS[nome]}
    </svg>
  );
}

const DO_TIPO: Record<TipoReserva, NomeIcone> = {
  voo: 'plane',
  trem: 'train-front',
  onibus: 'bus',
  traslado: 'car',
  hospedagem: 'bed-double',
  evento: 'ticket',
  atracao: 'landmark',
  restaurante: 'utensils',
  outro: 'star',
};

/** Quadrado com o ícone e a cor do tipo da reserva. */
export function IconeDoTipo({ tipo }: { tipo: TipoReserva }) {
  return (
    <span className={`ladrilho tipo-${tipo}`}>
      <Icone nome={DO_TIPO[tipo]} />
    </span>
  );
}

const DO_LUGAR: Record<TipoLugar, NomeIcone> = {
  museu: 'landmark',
  restaurante: 'utensils',
  cafe: 'coffee-cup',
  loja: 'shopping-bag',
  hotel: 'bed-double',
  parque: 'tree',
  atracao: 'camera',
};

/** Ícone do tipo do lugar, com o nome do tipo para o leitor de tela; sem tipo, o alfinete, que ele ignora. */
export function IconeDoLugar({ tipo, testid }: { tipo: TipoLugar | null | undefined; testid: string }) {
  return (
    <span data-testid={testid} className="tipo-lugar">
      <Icone nome={tipo ? DO_LUGAR[tipo] : 'map-pin'} />
      {tipo && <span className="so-leitor">{textos.lugares.tipos[tipo]}</span>}
    </span>
  );
}
