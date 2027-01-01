# Putting the table on your server

For Ubuntu with Nginx, behind Cloudflare. Replace `you@your-server` with how you log in over SSH.

## Once

**1. Copy the settings to the server.** On your own computer, in the project folder:

```
scp deploy/dnd-table.service deploy/nginx.conf you@your-server:
```

**2. Set up the service.** On the server:

```
ss -ltn | grep 8420
```

This should print nothing. If it does print something, the port is taken: choose another number, and use it in both `dnd-table.service` and `nginx.conf`.

```
sudo useradd --system --shell /usr/sbin/nologin dnd
sudo mv dnd-table.service /etc/systemd/system/
sudo chown root:root /etc/systemd/system/dnd-table.service
sudo systemctl daemon-reload
sudo systemctl enable dnd-table
```

**3. Install the table.** On your own computer:

```
./deploy/deploy.sh you@your-server
```

It should end with `active`.

**4. Get a certificate.** In the Cloudflare dashboard, open `r3v.rocks`, go to SSL/TLS, then Origin Server, and choose Create Certificate. Keep the suggested names, which include `*.r3v.rocks`. Cloudflare then shows a certificate and a private key. It shows the key only once, so keep the page open until both are saved.

On the server, paste the certificate into the first file and the private key into the second:

```
sudo mkdir -p /etc/ssl/dnd-table
sudo nano /etc/ssl/dnd-table/cert.pem
sudo nano /etc/ssl/dnd-table/key.pem
sudo chmod 600 /etc/ssl/dnd-table/key.pem
```

Never put the private key in this repo or in a chat.

Also check the encryption mode on the SSL/TLS overview page. It must be Full or Full (strict). With Flexible, visitors would be sent in circles. This setting is shared with your other sites, so make sure they have a certificate before you change it.

**5. Set up Nginx.** On the server:

```
sudo mv nginx.conf /etc/nginx/sites-available/dnd.r3v.rocks.conf
sudo ln -s /etc/nginx/sites-available/dnd.r3v.rocks.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

`nginx -t` checks the settings. If it finds a mistake, nothing is reloaded and your other sites keep running.

**6. Add the name in Cloudflare.** Under DNS, add a record for `dnd` that points to the same place as `r3v.rocks`, with the proxy on.

## Your room codes

```
sudo cat /var/lib/dnd-table/codes.txt
```

They stay the same after a restart or an update. As the DM, you also find the player code under Map settings.

## Updating

On your own computer, with the version you want checked out:

```
./deploy/deploy.sh you@your-server
```

## Moving a game to the server

Copy the `data` folder over, then swap it in while the table is stopped. This replaces the game on the server, including its codes.

```
scp -r data you@your-server:dnd-data
```

On the server:

```
sudo systemctl stop dnd-table
sudo cp dnd-data/* /var/lib/dnd-table/
sudo chown -R dnd:dnd /var/lib/dnd-table
sudo systemctl start dnd-table
rm -r dnd-data
```

## Backup

The table makes a copy every day in `/var/lib/dnd-table/backups`, and keeps the last 14. To see them:

```
sudo ls /var/lib/dnd-table/backups
```

To go back to one, choose its date. This throws away everything since then:

```
sudo systemctl stop dnd-table
sudo cp /var/lib/dnd-table/backups/room-2026-12-29.json /var/lib/dnd-table/room.json
sudo chown dnd:dnd /var/lib/dnd-table/room.json
sudo systemctl start dnd-table
```

Those copies are on the same server. For one that survives a broken server, run this on your own computer now and then:

```
ssh -t you@your-server 'sudo tar czf dnd-backup.tar.gz -C /var/lib dnd-table && sudo chown $USER dnd-backup.tar.gz'
scp you@your-server:dnd-backup.tar.gz .
```

## Safety

- The table counts wrong codes for each visitor, and Cloudflare tells it who that is. So keep the firewall closed for everybody except Cloudflare. Otherwise visitors could pretend to be somebody else each time.
- Keep Rocket Loader off in Cloudflare. It changes how scripts load, and the page refuses scripts that aren't its own.
- Go fixes safety problems now and then. The `toolchain` line in `go.mod` says which version builds the table. To move on, change it and deploy again.

## When something is wrong

| What you see | Where to look |
| --- | --- |
| Error 502 | The table isn't running: `sudo journalctl -u dnd-table -n 30` |
| Too many redirects | The encryption mode in Cloudflare is Flexible, see step 4 |
| Error 526 or 525 | The certificate doesn't fit the name, see step 4 |
| "Connection lost" that never goes away | The `/ws` part of the Nginx settings |
| Your other website instead of the table | The link in `sites-enabled`, or `server_name` |
