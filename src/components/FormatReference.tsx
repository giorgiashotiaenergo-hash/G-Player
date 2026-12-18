import React from 'react';

const VIDEO_SPECS = [
  {
    ext: 'MP4',
    codec: 'H.264 / AAC',
    note: 'უნივერსალური თავსებადობა ტელეფონებზე, ბრაუზერებსა და ტელევიზორებზე.',
  },
  {
    ext: 'MKV',
    codec: 'Matroska · H.264 / AAC',
    note: 'მაღალი ხარისხის კონტეინერი არქივირებისა და სტაბილური შენახვისთვის.',
  },
  {
    ext: 'WEBM',
    codec: 'VP9 / Opus',
    note: 'თანამედროვე ვებ-ფორმატი მცირე ზომითა და მკვეთრი გამოსახულებით.',
  },
  {
    ext: 'MOV',
    codec: 'QuickTime · H.264',
    note: 'ოპტიმალურია Apple მოწყობილობებისა და Final Cut / Premiere მონტაჟისთვის.',
  },
  {
    ext: 'AVI',
    codec: 'MPEG-4 / MP3',
    note: 'კლასიკური კონტეინერი ძველი მედია-პლეერებისა და ტექნიკისთვის.',
  },
  {
    ext: 'GIF',
    codec: 'Palettegen 12fps',
    note: 'უხმო ანიმაციური ციკლი პრეზენტაციებისა და სოციალური პოსტებისთვის.',
  },
];

const AUDIO_SPECS = [
  {
    ext: 'MP3',
    codec: 'LAME 128–320 kbps',
    note: 'სტანდარტული აუდიო ფორმატი ნებისმიერი მოწყობილობისა და პლეერისთვის.',
  },
  {
    ext: 'M4A',
    codec: 'AAC-LC · FastStart',
    note: 'უკეთესი ჟღერადობა მცირე ფაილის ზომით Apple და Android სისტემებზე.',
  },
  {
    ext: 'WAV',
    codec: 'PCM 16-bit შეუკუმშავი',
    note: 'სტუდიური ხარისხი აუდიო რედაქტორებში და პროფესიონალურ DAW-ში სამუშაოდ.',
  },
  {
    ext: 'FLAC',
    codec: 'Free Lossless Audio',
    note: 'სრული აუდიო არქივირება ხარისხის ყოველგვარი დანაკარგის გარეშე.',
  },
  {
    ext: 'OGG',
    codec: 'Vorbis VBR',
    note: 'ღია სტანდარტის აუდიო კოდეკი თამაშების, ვებისა და Linux სისტემებისთვის.',
  },
  {
    ext: 'OPUS',
    codec: 'LibOpus 128–320 kbps',
    note: 'თანამედროვე დაბალ-ბიტრეიტიანი კოდეკი მაქსიმალური სიწმინდით.',
  },
  {
    ext: 'AAC',
    codec: 'ADTS Raw Stream',
    note: 'სუფთა AAC ნაკადი მაუწყებლობისა და მობილური აპლიკაციებისთვის.',
  },
];

export const FormatReference: React.FC = () => {
  return (
    <div className="space-y-12 pt-12 border-t border-slate-200">
      <section id="formats">
        <div className="mb-6">
          <h2 className="text-xl font-semibold text-slate-900">მხარდაჭერილი ფორმატები და კოდეკები</h2>
          <p className="text-sm text-slate-600 mt-1">
            FFmpeg-ზე დაფუძნებული ზუსტი ტრანსკოდირება სრული ხარისხისა და სპეციფიკაციების შენარჩუნებით.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-slate-900 pb-3 border-b border-slate-200">
              ვიდეო კონტეინერები (6 ფორმატი)
            </h3>
            <dl className="divide-y divide-slate-100">
              {VIDEO_SPECS.map((item) => (
                <div key={item.ext} className="py-3 flex items-baseline justify-between gap-4">
                  <div className="min-w-0">
                    <dt className="text-sm font-semibold text-slate-900 font-mono">{item.ext}</dt>
                    <dd className="text-xs text-slate-600 mt-0.5">{item.note}</dd>
                  </div>
                  <span className="text-xs font-mono text-slate-500 whitespace-nowrap shrink-0">
                    {item.codec}
                  </span>
                </div>
              ))}
            </dl>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-slate-900 pb-3 border-b border-slate-200">
              აუდიო ფორმატები (7 ფორმატი)
            </h3>
            <dl className="divide-y divide-slate-100">
              {AUDIO_SPECS.map((item) => (
                <div key={item.ext} className="py-3 flex items-baseline justify-between gap-4">
                  <div className="min-w-0">
                    <dt className="text-sm font-semibold text-slate-900 font-mono">{item.ext}</dt>
                    <dd className="text-xs text-slate-600 mt-0.5">{item.note}</dd>
                  </div>
                  <span className="text-xs font-mono text-slate-500 whitespace-nowrap shrink-0">
                    {item.codec}
                  </span>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      <section id="sources" className="pt-12 border-t border-slate-200">
        <div className="mb-6">
          <h2 className="text-xl font-semibold text-slate-900">როგორ მუშაობს ნებისმიერი ლინკის ამოღება</h2>
          <p className="text-sm text-slate-600 mt-1">
            სამსაფეხურიანი ანალიზის სისტემა ავტომატურად არჩევს საუკეთესო გზას ნაკადის მოსაპოვებლად.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="text-xs font-mono font-medium text-blue-700 mb-2">01. ვიდეო და აუდიო პლატფორმები</div>
            <h3 className="text-base font-semibold text-slate-900">მედია-ჰოსტინგების მხარდაჭერა</h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              ამოიცნობს პლატფორმებს (Archive.org, Vimeo, SoundCloud, TikTok, Twitch, YouTube, ფლეილისტები და სხვა 1000+ საიტი) და იღებს მაქსიმალურ ხელმისაწვდომ ხარისხს.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="text-xs font-mono font-medium text-blue-700 mb-2">02. პირდაპირი ფაილები და HLS</div>
            <h3 className="text-base font-semibold text-slate-900">პირდაპირი ნაკადების პრობირება</h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              პირდაპირი .mp4, .mkv, .webm, .mp3, .wav, .m3u8 (HLS) ან .mpd (DASH) ბმულები მუშავდება FFprobe-ით და გარდაიქმნება ერთი ნაბიჯით.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="text-xs font-mono font-medium text-blue-700 mb-2">03. ნებისმიერი ვებგვერდი</div>
            <h3 className="text-base font-semibold text-slate-900">HTML მედია-სკანერი</h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              სტატიის ან საიტის ბმულის ჩასმისას სისტემა პოულობს ჩაშენებულ &lt;video&gt;, &lt;audio&gt;, OpenGraph და სხვა ფარულ მედია-ნაკადებს არჩევნისთვის.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
