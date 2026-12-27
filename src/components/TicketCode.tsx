import { QRCodeSVG } from 'qrcode.react';

export function TicketCode({ code }: { code: string }) {
  return (
    <QRCodeSVG
      xmlns="http://www.w3.org/2000/svg"
      value={code}
      size={212}
      marginSize={4}
      level="M"
      aria-label="本人签到二维码"
      role="img"
    />
  );
}
