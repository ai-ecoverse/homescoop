import { licenceFilesSpec } from '../../../scripts/browser-cert/licence-files.mjs';

const mit = 'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.';
const bsdBinary = 'Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.';
const legal = [
  '[regparse.c]',
  'K.Kosako',
  '[missing/dtoa.c]',
  'Copyright (c) 1991, 2000, 2001:: by Lucent Technologies.',
  '[missing/mt19937.c]',
  'Coded by Takuji Nishimura and Makoto Matsumoto.',
  '[st.c]',
  '[ext/digest/sha2/sha2.c]',
  'Aaron D. Gifford',
  '[ext/digest/md5/md5.c]',
  '[vsnprintf.c]',
  '[missing/setproctitle.c]',
  '[coroutine]',
  '[ccan/list/list.h]',
  '[lib/rubygems.rb]',
  '== MIT License',
  mit,
  '== Old-style BSD license',
  bsdBinary,
];

export const want = {
  LICENSE: [
    '==> COPYING <==',
    'Ruby is copyrighted free software by Yukihiro Matsumoto',
    '2-clause BSDL (see the file BSDL), or the conditions below:',
    '==> BSDL <==',
    'Copyright (C) 1993-2013 Yukihiro Matsumoto. All rights reserved.',
    bsdBinary,
  ],
  LEGAL: ['LEGAL NOTICE INFORMATION', ...legal],
  'THIRD-PARTY-NOTICES.md': ['## Ruby 3.4.13 bundled third-party code (upstream LEGAL)', 'LEGAL NOTICE INFORMATION', ...legal, '## OpenSSL 3.5.10 (@ai-ecoverse/wasix-openssl 3.5.10-1), Apache-2.0', '## zlib 1.4 (@ai-ecoverse/wasix-zlib 1.4.0-1)', '## libyaml 0.2.7, MIT', '## debug 1.11.2 (its C extension), Ruby OR BSD-2-Clause'],
};

export default licenceFilesSpec(want);
