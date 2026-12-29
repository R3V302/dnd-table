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
sudo journalctl -u dnd-table | grep code
```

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

The whole game is in `/var/lib/dnd-table`. This makes a copy with today's date in your home folder:

```
sudo tar czf ~/dnd-$(date +%F).tar.gz -C /var/lib dnd-table
```

## When something is wrong

| What you see | Where to look |
| --- | --- |
| Error 502 | The table isn't running: `sudo journalctl -u dnd-table -n 30` |
| Too many redirects | The encryption mode in Cloudflare is Flexible, see step 4 |
| Error 526 or 525 | The certificate doesn't fit the name, see step 4 |
| "Connection lost" that never goes away | The `/ws` part of the Nginx settings |
| Your other website instead of the table | The link in `sites-enabled`, or `server_name` |
