package main

// Who may see and change what. This is the only file that decides, so if you
// wonder "could a player do that?", the answer is here.

// canSeeToken: players never hear about hidden tokens, or about tokens in the
// dark when vision is limited. They always see their own.
func (t *Table) canSeeToken(p *Player, token *Token) bool {
	if p.dm {
		return true
	}
	if t.sceneOf(p) != t.scene {
		return false // they are somewhere else, and don't know this map
	}
	if t.ownsToken(p, token) {
		return true
	}
	return !token.Hidden && (!t.scene.Map.Vision || t.inSight(p, token))
}

// canSeeCharacter: sheets that belong to nobody are the DM's secret.
func (t *Table) canSeeCharacter(p *Player, c *Character) bool {
	return p.dm || c.OwnerID != ""
}

func (t *Table) canEditToken(p *Player, token *Token) bool {
	return p.dm || t.ownsToken(p, token)
}

func (t *Table) canEditCharacter(p *Player, c *Character) bool {
	return p.dm || (c.OwnerID != "" && c.OwnerID == p.personID)
}

func (t *Table) ownsToken(p *Player, token *Token) bool {
	character, found := t.room.Characters[token.CharacterID]
	return found && character.OwnerID != "" && character.OwnerID == p.personID
}

// keepSecretFields undoes changes that only the DM may make.
func (token *Token) keepSecretFields(before Token) {
	token.Hidden = before.Hidden
	token.CharacterID = before.CharacterID
	token.Size = before.Size
	token.Name = before.Name
	token.Side = before.Side
}

// tell brings every player up to date about one token or character. Each
// player's "knows" list says what their browser has, so a token that becomes
// visible arrives as new, and one that becomes hidden disappears.
//
// Everything about tokens and characters must be sent through here. With nil
// fields, it only makes things appear or disappear.
func (t *Table) tell(collection, id string, fields any, by string) {
	var item any
	var canSee func(p *Player) bool

	switch collection {
	case "tokens":
		if token, found := t.scene.Tokens[id]; found {
			item = token
			canSee = func(p *Player) bool { return t.sceneOf(p) == t.scene && t.canSeeToken(p, token) }
		}
	case "characters":
		if character, found := t.room.Characters[id]; found {
			item = character
			canSee = func(p *Player) bool { return t.canSeeCharacter(p, character) }
		}
	case "monsters":
		if monster, found := t.room.Monsters[id]; found {
			item = monster
			// These are the real numbers. The DM's own list is the same everywhere.
			canSee = func(p *Player) bool { return p.dm && (monster.Saved || t.sceneOf(p) == t.scene) }
		}
	}

	for _, p := range t.players {
		visible := item != nil && canSee(p)
		switch {
		case visible && !p.knows[id]:
			p.knows[id] = true
			p.sendObject(object{"type": "added", "collection": collection, "item": item, "by": by})
		case visible && fields == nil:
			// Nothing new for them.
		case visible:
			p.sendObject(object{"type": "updated", "collection": collection, "id": id, "fields": fields, "by": by})
		case p.knows[id]:
			delete(p.knows, id)
			p.sendObject(object{"type": "removed", "collection": collection, "id": id})
		}
	}
}
