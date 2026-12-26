// Joca Studio — chegar ao computador fora de casa: a pessoa cria a rede privada dela. Passos confirmados
// na documentação do Tailscale (tailscale.com/docs/how-to/quickstart, /docs/install/ios e /android).
import { useGT } from "gt-react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../../components/ui/dialog";
import { QRCodeSvg } from "../../components/ui/qr-code";

const TRANSFERIR = "https://tailscale.com/download";

export function LinhaForaDeCasa() {
  const gt = useGT();
  return (
    <SettingsRow
      id="joca-outside-home"
      title={gt`Outside home`}
      description={gt`Reach this computer from your phone anywhere.`}
      control={
        <Dialog>
          <DialogTrigger render={<Button size="sm" variant="outline" />}>
            {gt`Show the steps`}
          </DialogTrigger>
          <DialogPopup className="max-w-md">
            <DialogHeader>
              <DialogTitle>{gt`Use outside home`}</DialogTitle>
              <DialogDescription>
                {gt`Your phone reaches this computer through a private network in your own Tailscale account, with no router settings.`}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <ol className="flex list-decimal flex-col gap-4 ps-5 text-sm">
                <li>
                  <p>{gt`On this computer, install Tailscale and sign in.`}</p>
                  <a
                    className="text-foreground underline underline-offset-4"
                    href={TRANSFERIR}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {gt`Download Tailscale`}
                  </a>
                </li>
                <li>
                  <p>{gt`On your phone, scan this code, install Tailscale and sign in with the same account.`}</p>
                  <div className="mt-2 w-fit rounded-lg bg-white p-2">
                    <QRCodeSvg
                      value={TRANSFERIR}
                      size={132}
                      level="M"
                      title={gt`Code for the Tailscale download page`}
                    />
                  </div>
                </li>
                <li>
                  <p>{gt`Turn on Network access here. Then open Joca Studio on the phone while still on your home Wi-Fi, so it learns the private address.`}</p>
                </li>
              </ol>
              <p className="mt-4 text-sm text-muted-foreground">
                {gt`Phone not connected yet? In the list of addresses, set the Tailscale one as default before you create the link.`}
              </p>
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button size="sm" />}>{gt`Done`}</DialogClose>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      }
    />
  );
}
